/**
 * The table and the mail service, behind the small interfaces core.mjs asks for.
 *
 * Keys (docs/adr/0012-modules.md, and what this module adds to them):
 *   PAGE#{page}       COMMENT#{at}#{random}     a comment. In a comment's id the # is a ~
 *   PAGE#{page}       REACTION#{visitor}        kind: like or dislike
 *   PAGE#{page}       TOTALS                    like, dislike
 *   FEEDBACK#{id}     META                      kind, text
 *   CONTACT#{id}      META                      name, email, text. Removes itself after a year
 *   PERSON#{sub}      PROFILE                   name, email, mailToken, mailsOff, lastActive
 *   PERSON#{sub}      ENTRY#{page}#{at}#{random}   points at a comment: finds one person's comments
 *   MAIL#{hash}       CONTACT#{id}              points at a contact message, by its address
 *   COUNT#{what}#{period}  META                 a day's count, removed by the table
 *
 * Index byState: `state` is the kind and what it is (comment#waiting), `at` is when it was sent.
 * Only comments, feedback and contact messages have both, so only they are in it.
 */
import {
  BatchGetItemCommand,
  DeleteItemCommand,
  GetItemCommand,
  QueryCommand,
  TransactWriteItemsCommand,
  UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { setTimeout as wait } from 'node:timers/promises';
import { makeMail as makeSender } from '../newsletter/aws.mjs';
import { sha256 } from '../newsletter/core.mjs';
import { noteActive } from './core.mjs';
import { personIn } from './session.mjs';

/**
 * @typedef {import('@aws-sdk/client-dynamodb').AttributeValue} Value
 * @typedef {Record<string, Value>} Item
 * @typedef {import('@aws-sdk/client-dynamodb').TransactWriteItem} Write
 */

/** How many comments one answer holds, how many the table looks at a time, and how often. */
const PAGE_SIZE = 50;
const LOOK_AT = 100;
const ROUNDS = 4;

/** @param {string} value @returns {Value} */
const S = (value) => ({ S: value });
/** @param {string} pk @param {string} sk @returns {Item} */
const key = (pk, sk) => ({ pk: S(pk), sk: S(sk) });
/** @param {string} page @param {string} id */
const commentKey = (page, id) => key(`PAGE#${page}`, `COMMENT#${id.replace('~', '#')}`);
/** @param {string} person @param {string} page @param {string} id */
const entryKey = (person, page, id) =>
  key(`PERSON#${person}`, `ENTRY#${page}#${id.replace('~', '#')}`);
/** @param {string} person */
const profileKey = (person) => key(`PERSON#${person}`, 'PROFILE');
/** COMMENT#{at}#{random} to {at}~{random}. @param {Item} item */
const idOf = (item) => (item.sk?.S ?? '').split('#').slice(-2).join('~');

/** @param {Item} item @returns {import('./core.mjs').Comment} */
const toComment = (item) => ({
  id: idOf(item),
  at: item.at?.S ?? '',
  name: item.name?.S ?? '',
  text: item.text?.S ?? '',
  ...(item.parent?.S ? { parent: item.parent.S } : {}),
});
/** @param {Item} item */
const stateOf = (item) =>
  /** @type {import('./core.mjs').CommentState} */ ((item.state?.S ?? '').split('#')[1]);

/** Run a write that carries a condition: true when it held. @param {Promise<unknown>} write */
async function held(write) {
  try {
    await write;
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
    throw error;
  }
}

/**
 * @param {Pick<import('@aws-sdk/client-dynamodb').DynamoDBClient, 'send'>} client
 * @param {string} table
 * @param {(ms: number) => Promise<unknown>} [pause]
 */
export function makeStore(client, table, pause = wait) {
  const TableName = table;

  /**
   * All of it or none of it. True when it was written, false when a condition did not hold.
   * Two at once on the same item is no reason to fail (everybody's reaction to a page changes
   * the same totals): DynamoDB refuses one of them whole, and that one is tried again.
   * @param {Write[]} writes
   */
  const together = async (writes) => {
    for (let i = 0; ; i += 1) {
      try {
        await client.send(new TransactWriteItemsCommand({ TransactItems: writes }));
        return true;
      } catch (error) {
        if (!(error instanceof Error) || error.name !== 'TransactionCanceledException') throw error;
        const { CancellationReasons: reasons = [] } =
          /** @type {{ CancellationReasons?: { Code?: string }[] }} */ (error);
        if (reasons.some(({ Code }) => Code === 'ConditionalCheckFailed')) return false;
        if (i === 5 || !reasons.some(({ Code }) => Code === 'TransactionConflict')) throw error;
        await pause(20 * 2 ** i * (0.5 + Math.random()));
      }
    }
  };

  /** @param {Item} Key @param {boolean} [ConsistentRead] */
  const get = async (Key, ConsistentRead) =>
    (await client.send(new GetItemCommand({ TableName, Key, ConsistentRead }))).Item;

  /** Every key under one partition that starts like this. @param {string} pk @param {string} start */
  async function* keysOf(pk, start) {
    /** @type {Item | undefined} */
    let from;
    do {
      /** @type {import('@aws-sdk/client-dynamodb').QueryCommandOutput} */
      const found = await client.send(
        new QueryCommand({
          TableName,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :start)',
          ExpressionAttributeValues: { ':pk': S(pk), ':start': S(start) },
          ProjectionExpression: 'pk, sk',
          ConsistentRead: true,
          ExclusiveStartKey: from,
        }),
      );
      yield* found.Items ?? [];
      from = found.LastEvaluatedKey;
    } while (from);
  }

  /** @type {import('./core.mjs').Store} */
  const visitors = {
    count: (what, period, cap, days) =>
      held(
        client.send(
          new UpdateItemCommand({
            TableName,
            Key: key(`COUNT#${what}#${period}`, 'META'),
            UpdateExpression: 'SET expiresAt = if_not_exists(expiresAt, :gone) ADD #n :one',
            ConditionExpression: 'attribute_not_exists(#n) OR #n < :cap',
            ExpressionAttributeNames: { '#n': 'n' },
            ExpressionAttributeValues: {
              ':one': { N: '1' },
              ':cap': { N: String(cap) },
              ':gone': { N: String(Math.floor(Date.now() / 1000) + days * 86_400) },
            },
          }),
        ),
      ),

    async shown(page, { after, newest }) {
      /** @type {import('./core.mjs').Comment[]} */
      const comments = [];
      let from = after ? commentKey(page, after) : undefined;
      // Waiting and hidden ones lie between the shown ones, so one look may not be enough. After
      // a few the answer goes out as it is, with where to go on.
      for (let i = 0; i < ROUNDS; i += 1) {
        /** @type {import('@aws-sdk/client-dynamodb').QueryCommandOutput} */
        const found = await client.send(
          new QueryCommand({
            TableName,
            KeyConditionExpression: 'pk = :pk AND begins_with(sk, :comment)',
            FilterExpression: '#state = :shown',
            // Who wrote it is not asked for, so it cannot be given away.
            ProjectionExpression: 'sk, #at, #name, #text, #parent',
            ExpressionAttributeNames: {
              '#state': 'state',
              '#at': 'at',
              '#name': 'name',
              '#text': 'text',
              '#parent': 'parent',
            },
            ExpressionAttributeValues: {
              ':pk': S(`PAGE#${page}`),
              ':comment': S('COMMENT#'),
              ':shown': S('comment#shown'),
            },
            ScanIndexForward: !newest,
            Limit: LOOK_AT,
            ExclusiveStartKey: from,
          }),
        );
        comments.push(...(found.Items ?? []).map(toComment));
        from = found.LastEvaluatedKey;
        if (comments.length > PAGE_SIZE) {
          const kept = comments.slice(0, PAGE_SIZE);
          return { comments: kept, next: kept[PAGE_SIZE - 1].id };
        }
        if (!from) return { comments };
      }
      return { comments, next: from && idOf(from) };
    },

    async own(person, page) {
      const { Items = [] } = await client.send(
        new QueryCommand({
          TableName,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :page)',
          ExpressionAttributeValues: { ':pk': S(`PERSON#${person}`), ':page': S(`ENTRY#${page}#`) },
          ProjectionExpression: 'sk',
          ScanIndexForward: false,
          Limit: PAGE_SIZE,
        }),
      );
      /** @type {Item[] | undefined} */
      let Keys = Items.map((item) => commentKey(page, idOf(item)));
      /** @type {Item[]} */
      const found = [];
      for (let i = 0; Keys?.length && i < ROUNDS; i += 1) {
        /** @type {import('@aws-sdk/client-dynamodb').BatchGetItemCommandOutput} */
        const answer = await client.send(
          new BatchGetItemCommand({ RequestItems: { [table]: { Keys } } }),
        );
        found.push(...(answer.Responses?.[table] ?? []));
        Keys = answer.UnprocessedKeys?.[table]?.Keys;
      }
      return found
        .filter((item) => item.person?.S === person)
        .map((item) => ({ ...toComment(item), state: stateOf(item) }))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
    },

    async person(person) {
      const item = await get(profileKey(person));
      return item
        ? {
            name: item.name?.S,
            email: item.email?.S,
            mailToken: item.mailToken?.S,
            mailsOff: item.mailsOff?.BOOL ?? false,
            lastActive: item.lastActive?.S,
          }
        : null;
    },

    addComment({ page, id, at, name, text, parent, person, email, mailToken }) {
      /** @type {Write[]} */
      const writes = [
        {
          Put: {
            TableName,
            Item: {
              ...commentKey(page, id),
              state: S('comment#waiting'),
              at: S(at),
              // For the console, which finds comments through the index.
              page: S(page),
              id: S(id),
              name: S(name),
              text: S(text),
              person: S(person),
              ...(parent ? { parent: S(parent) } : {}),
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          },
        },
        { Put: { TableName, Item: entryKey(person, page, id) } },
        {
          Update: {
            TableName,
            Key: profileKey(person),
            UpdateExpression:
              'SET #name = :name, email = :email, lastActive = :day, mailToken = if_not_exists(mailToken, :token)',
            ExpressionAttributeNames: { '#name': 'name' },
            ExpressionAttributeValues: {
              ':name': S(name),
              ':email': S(email),
              ':day': S(at.slice(0, 10)),
              ':token': S(mailToken),
            },
          },
        },
      ];
      if (parent)
        writes.push({
          ConditionCheck: {
            TableName,
            Key: commentKey(page, parent),
            // One level deep: an answer cannot be answered.
            ConditionExpression: '#state = :shown AND attribute_not_exists(#parent)',
            ExpressionAttributeNames: { '#state': 'state', '#parent': 'parent' },
            ExpressionAttributeValues: { ':shown': S('comment#shown') },
          },
        });
      return together(writes);
    },

    removeComment: (page, id, person) =>
      together([
        {
          Delete: {
            TableName,
            Key: commentKey(page, id),
            ConditionExpression: 'person = :person',
            ExpressionAttributeValues: { ':person': S(person) },
          },
        },
        { Delete: { TableName, Key: entryKey(person, page, id) } },
      ]),

    async reactions(page, visitor) {
      const [totals, yours] = await Promise.all([
        get(key(`PAGE#${page}`, 'TOTALS'), true),
        visitor ? get(key(`PAGE#${page}`, `REACTION#${visitor}`), true) : undefined,
      ]);
      return {
        like: Number(totals?.like?.N ?? 0),
        dislike: Number(totals?.dislike?.N ?? 0),
        yours: /** @type {import('./core.mjs').Reaction} */ (yours?.kind?.S ?? 'none'),
      };
    },

    swapReaction(page, visitor, from, to) {
      const Key = key(`PAGE#${page}`, `REACTION#${visitor}`);
      // The reaction must still be what was read, or neither it nor the totals change.
      const still =
        from === 'none'
          ? { ConditionExpression: 'attribute_not_exists(pk)' }
          : {
              ConditionExpression: 'kind = :from',
              ExpressionAttributeValues: { ':from': S(from) },
            };
      /** @param {'like' | 'dislike'} kind */
      const change = (kind) => ({ N: String(Number(to === kind) - Number(from === kind)) });
      return together([
        to === 'none'
          ? { Delete: { TableName, Key, ...still } }
          : { Put: { TableName, Item: { ...Key, kind: S(to) }, ...still } },
        {
          Update: {
            TableName,
            Key: key(`PAGE#${page}`, 'TOTALS'),
            UpdateExpression: 'ADD #like :like, #dislike :dislike',
            ExpressionAttributeNames: { '#like': 'like', '#dislike': 'dislike' },
            ExpressionAttributeValues: { ':like': change('like'), ':dislike': change('dislike') },
          },
        },
      ]);
    },

    async addFeedback({ id, at, kind, text, page }) {
      await together([
        {
          Put: {
            TableName,
            Item: {
              ...key(`FEEDBACK#${id}`, 'META'),
              state: S('feedback#new'),
              at: S(at),
              id: S(id),
              kind: S(kind),
              text: S(text),
              ...(page ? { page: S(page) } : {}),
            },
          },
        },
      ]);
    },

    async addContact({ id, at, name, email, text, expiresAt }) {
      const gone = { expiresAt: { N: String(expiresAt) } };
      await together([
        {
          Put: {
            TableName,
            Item: {
              ...key(`CONTACT#${id}`, 'META'),
              state: S('contact#new'),
              at: S(at),
              id: S(id),
              name: S(name),
              email: S(email),
              text: S(text),
              ...gone,
            },
          },
        },
        {
          Put: {
            TableName,
            Item: { ...key(`MAIL#${sha256(email.toLowerCase())}`, `CONTACT#${id}`), ...gone },
          },
        },
      ]);
    },

    async setMails(person, off) {
      await client.send(
        new UpdateItemCommand({
          TableName,
          Key: profileKey(person),
          UpdateExpression: 'SET mailsOff = :off',
          ExpressionAttributeValues: { ':off': { BOOL: off } },
        }),
      );
    },

    stopMails: (person, mailToken) =>
      held(
        client.send(
          new UpdateItemCommand({
            TableName,
            Key: profileKey(person),
            UpdateExpression: 'SET mailsOff = :off',
            ConditionExpression: 'mailToken = :token',
            ExpressionAttributeValues: { ':off': { BOOL: true }, ':token': S(mailToken) },
          }),
        ),
      ),

    active: (person, day) =>
      held(
        client.send(
          new UpdateItemCommand({
            TableName,
            Key: profileKey(person),
            UpdateExpression: 'SET lastActive = :day',
            ConditionExpression: 'attribute_not_exists(lastActive) OR lastActive < :day',
            ExpressionAttributeValues: { ':day': S(day) },
          }),
        ),
      ),
  };

  /** @type {Omit<import('./core.mjs').DeskStore, 'count' | 'person'>} */
  const desk = {
    async setState(page, id, to, at) {
      try {
        const { Attributes: old = {} } = await client.send(
          new UpdateItemCommand({
            TableName,
            Key: commentKey(page, id),
            UpdateExpression:
              to === 'shown'
                ? 'SET #state = :to, shownAt = if_not_exists(shownAt, :at)'
                : 'SET #state = :to',
            // An update would otherwise bring back a comment its writer just deleted.
            ConditionExpression: 'attribute_exists(pk) AND #state <> :to',
            ExpressionAttributeNames: { '#state': 'state' },
            ExpressionAttributeValues: {
              ':to': S(`comment#${to}`),
              ...(to === 'shown' ? { ':at': S(at) } : {}),
            },
            ReturnValues: 'ALL_OLD',
          }),
        );
        return {
          first: !old.shownAt,
          person: old.person?.S ?? '',
          ...(old.parent?.S ? { parent: old.parent.S } : {}),
        };
      } catch (error) {
        if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return null;
        throw error;
      }
    },

    async comment(page, id) {
      const item = await get(commentKey(page, id));
      return item ? { person: item.person?.S ?? '', state: stateOf(item) } : null;
    },

    finish: (kind, id) =>
      held(
        client.send(
          new UpdateItemCommand({
            TableName,
            Key: key(`${kind.toUpperCase()}#${id}`, 'META'),
            UpdateExpression: 'SET #state = :done',
            ConditionExpression: '#state = :new',
            ExpressionAttributeNames: { '#state': 'state' },
            ExpressionAttributeValues: { ':done': S(`${kind}#done`), ':new': S(`${kind}#new`) },
          }),
        ),
      ),

    async forget(person, email) {
      const gone = { comments: 0, contacts: 0 };
      const remove = (/** @type {Item} */ Key) =>
        client.send(new DeleteItemCommand({ TableName, Key }));
      const address = email ?? (await visitors.person(person))?.email;

      // Each pointer goes with, or after, what it points at. If this stops half way, running it
      // again finds the rest. The profile goes last: it holds the address.
      for await (const entry of keysOf(`PERSON#${person}`, 'ENTRY#')) {
        const [, page = ''] = (entry.sk?.S ?? '').split('#');
        if (await visitors.removeComment(page, idOf(entry), person)) gone.comments += 1;
        else await remove({ pk: entry.pk, sk: entry.sk });
      }
      if (address) {
        for await (const pointer of keysOf(`MAIL#${sha256(address.toLowerCase())}`, 'CONTACT#')) {
          await remove(key(pointer.sk?.S ?? '', 'META'));
          await remove({ pk: pointer.pk, sk: pointer.sk });
          gone.contacts += 1;
        }
      }
      await remove(profileKey(person));
      return gone;
    },
  };
  return { ...visitors, ...desk };
}

/**
 * The newsletter's sender, except that a message may say where its answers go.
 * @param {Parameters<typeof makeSender>[0]} client
 * @param {{ from: string, replyTo: string }} sender
 * @returns {import('./core.mjs').Mail}
 */
export const makeMail = (client, { from, replyTo }) => ({
  send: ({ replyTo: answersTo, ...message }) =>
    makeSender(client, { from, replyTo: answersTo ?? replyTo }).send(message),
});

/**
 * For the accounts module: note that a signed-in person was here, at most once a day.
 * Give it the access token AFTER Cognito has accepted it. It never throws.
 * @param {Pick<import('@aws-sdk/client-dynamodb').DynamoDBClient, 'send'>} client
 * @param {string} table
 * @param {import('./core.mjs').Deps['log']} log
 * @returns {(access: string) => Promise<void>}
 */
export function makeSeen(client, table, log) {
  const store = makeStore(client, table);
  return async (access) => {
    const person = personIn(access);
    if (person) await noteActive({ store, now: () => new Date(), log }, person);
  };
}
