/**
 * The table, the queue, the timers and the mail service, behind the small interfaces core.mjs,
 * public.mjs and events.mjs ask for. The keys are in docs/adr/0012-modules.md. Added to those:
 *
 *   PERSON#{id} / STOPPED      a bounce or a spam report: nothing more is sent to them
 *   VIDEO#{id}, POST#{id}      a video or a post that was seen, and if it was announced
 *   SETTINGS / HUB             until when YouTube's hub calls us
 *   COUNT#{day} / SENT         emails sent that day
 *   MSG#{id} / EVENT#{type}    type: delivered, bounced, spam, rejected, click-{n}, robot-{n}
 *
 * Commands of clients that are not used elsewhere come in from the entry files, so the rules and
 * the requests are tested without them.
 */
import {
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
  ScanCommand,
  UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { GetParameterCommand, PutParameterCommand } from '@aws-sdk/client-ssm';
import { randomBytes } from 'node:crypto';
import { errorName } from '../newsletter/core.mjs';
import { DEFAULT_SETTINGS } from './defaults.mjs';
import { isChannel } from './youtube.mjs';

/** Messages, clicks and finished journeys are kept this long. People who were stopped stay. */
const KEEP_DAYS = 400;

/**
 * @typedef {import('@aws-sdk/client-dynamodb').AttributeValue} Value
 * @typedef {Record<string, Value>} Item
 * @typedef {Pick<import('@aws-sdk/client-dynamodb').DynamoDBClient, 'send'>} Database
 * @typedef {{ send: (command: any) => Promise<any> }} Client
 * @typedef {new (input: any) => any} Command
 */

/** @param {string} from an ISO time @param {number} [days] @returns {Value} */
const gone = (from, days = KEEP_DAYS) => ({
  N: String(Math.floor(Date.parse(from) / 1000) + days * 86_400),
});

/** True when the condition held, false when it did not. @param {Promise<unknown>} write */
async function held(write) {
  try {
    await write;
    return true;
  } catch (error) {
    if (errorName(error) === 'ConditionalCheckFailedException') return false;
    throw error;
  }
}

/** @param {string} text @param {number} low @param {number} high @param {number} otherwise */
function numberIn(text, low, high, otherwise) {
  const value = Number(text);
  return text !== '' && value >= low && value <= high ? value : otherwise;
}

/** @param {import('./core.mjs').NewsKind} kind @param {string} id */
const newsKey = (kind, id) => ({ pk: { S: `${kind.toUpperCase()}#${id}` }, sk: { S: 'META' } });

/** @param {Item} item @returns {import('./defaults.mjs').Step | null} */
function stepIn(item) {
  const n = Number(/^STEP#(\d{2})$/.exec(item.sk?.S ?? '')?.[1] ?? 0);
  const subject = item.subject?.S?.trim() ?? '';
  // A step without a subject or with a wrong number is not sent, and the next one counts.
  const afterDays = numberIn(item.afterDays?.N ?? '', 0, 365, -1);
  if (n === 0 || subject === '' || afterDays < 0) return null;
  return {
    n,
    afterDays,
    subject,
    opening: item.opening?.S ?? '',
    lines: (item.lines?.L ?? []).flatMap((line) => (line.S ? [line.S] : [])),
    buttonText: item.buttonText?.S ?? '',
    buttonUrl: item.buttonUrl?.S ?? '',
  };
}

/** The worker's store. @param {Database} client @param {{ messages: string, people: string }} tables @returns {import('./core.mjs').Store} */
export function makeStore(client, { messages, people }) {
  /** @param {string} pk @param {string} sk @returns {Promise<Item | null>} */
  const get = async (pk, sk) => {
    const { Item } = await client.send(
      new GetItemCommand({
        TableName: messages,
        Key: { pk: { S: pk }, sk: { S: sk } },
        ConsistentRead: true,
      }),
    );
    return Item ?? null;
  };
  /** @param {Item} Item */
  const add = (Item) =>
    held(
      client.send(
        new PutItemCommand({
          TableName: messages,
          Item,
          ConditionExpression: 'attribute_not_exists(pk)',
        }),
      ),
    );

  return {
    async settings() {
      const item = (await get('SETTINGS', 'META')) ?? {};
      const channelId = item.channelId?.S ?? '';
      // Anything that is not a time means off.
      const time = (/** @type {Value | undefined} */ value) => {
        const from = Date.parse(value?.S ?? '');
        return Number.isNaN(from) ? '' : new Date(from).toISOString();
      };
      return {
        dailyCap: numberIn(item.dailyCap?.N ?? '', 0, 50_000, DEFAULT_SETTINGS.dailyCap),
        perSecond: numberIn(item.perSecond?.N ?? '', 0.1, 14, DEFAULT_SETTINGS.perSecond),
        channelId: isChannel(channelId) ? channelId : '',
        announceFrom: time(item.announceFrom),
        announcePostsFrom: time(item.announcePostsFrom),
      };
    },

    async person(id) {
      const { Item } = await client.send(
        new GetItemCommand({
          TableName: people,
          Key: { pk: { S: `sub#${id}` } },
          ConsistentRead: true,
          ProjectionExpression: 'email, #token, createdAt',
          ExpressionAttributeNames: { '#token': 'token' },
        }),
      );
      const [email, token, createdAt] = [Item?.email?.S, Item?.token?.S, Item?.createdAt?.S];
      return email && token && createdAt ? { email, token, createdAt } : null;
    },

    async *people(after) {
      /** @type {Item | undefined} */
      let from = after ? { pk: { S: `sub#${after}` } } : undefined;
      do {
        /** @type {import('@aws-sdk/client-dynamodb').ScanCommandOutput} */
        const page = await client.send(
          new ScanCommand({
            TableName: people,
            // The keys alone. The role is not allowed to read more than this in a list.
            Select: 'SPECIFIC_ATTRIBUTES',
            ProjectionExpression: 'pk',
            FilterExpression: 'begins_with(pk, :sub)',
            ExpressionAttributeValues: { ':sub': { S: 'sub#' } },
            ExclusiveStartKey: from,
          }),
        );
        for (const item of page.Items ?? []) yield (item.pk?.S ?? '').slice('sub#'.length);
        from = page.LastEvaluatedKey;
      } while (from);
    },

    stopped: async (id) => (await get(`PERSON#${id}`, 'STOPPED')) !== null,

    async journey(id) {
      const { Items = [] } = await client.send(
        new QueryCommand({
          TableName: messages,
          KeyConditionExpression: 'pk = :pk',
          ExpressionAttributeValues: { ':pk': { S: `JOURNEY#${id}` } },
          ConsistentRead: true,
        }),
      );
      const meta = Items.find((item) => item.sk?.S === 'META');
      if (!meta) return null;
      // The table gives them in the order of the key, which is the order of the steps.
      const steps = Items.flatMap((item) => stepIn(item) ?? []);
      return { id, name: meta.name?.S ?? '', on: meta.on?.BOOL === true, steps };
    },

    async seed(journeys) {
      await add({
        pk: { S: 'SETTINGS' },
        sk: { S: 'META' },
        dailyCap: { N: String(DEFAULT_SETTINGS.dailyCap) },
        perSecond: { N: String(DEFAULT_SETTINGS.perSecond) },
        channelId: { S: DEFAULT_SETTINGS.channelId },
        announceFrom: { S: DEFAULT_SETTINGS.announceFrom },
        announcePostsFrom: { S: DEFAULT_SETTINGS.announcePostsFrom },
      });
      for (const { id, name, on, steps } of journeys) {
        const pk = { S: `JOURNEY#${id}` };
        // A journey that is there belongs to the owner: a step they deleted does not come back.
        if (await get(pk.S, 'META')) continue;
        for (const step of steps)
          await add({
            pk,
            sk: { S: `STEP#${String(step.n).padStart(2, '0')}` },
            afterDays: { N: String(step.afterDays) },
            subject: { S: step.subject },
            opening: { S: step.opening },
            lines: { L: step.lines.map((line) => ({ S: line })) },
            buttonText: { S: step.buttonText },
            buttonUrl: { S: step.buttonUrl },
          });
        // Last, so that a journey that is there is a whole one.
        await add({ pk, sk: { S: 'META' }, name: { S: name }, on: { BOOL: on } });
      }
    },

    async progress(person, journey, { joined, state, step, nextAt }) {
      await client.send(
        new PutItemCommand({
          TableName: messages,
          Item: {
            pk: { S: `PERSON#${person}` },
            sk: { S: `JOURNEY#${journey}` },
            joined: { S: joined },
            state: { S: state },
            step: { N: String(step) },
            ...(nextAt ? { nextAt: { S: nextAt } } : {}),
            expiresAt: gone(nextAt ?? new Date().toISOString()),
          },
        }),
      );
    },

    claim: ({ id, kind, about, person, day, at }) =>
      held(
        client.send(
          new PutItemCommand({
            TableName: messages,
            Item: {
              pk: { S: `MSG#${id}` },
              sk: { S: 'META' },
              kind: { S: kind },
              about: { S: about },
              ...(person ? { person: { S: person } } : {}),
              state: { S: 'sending' },
              day: { S: day },
              at: { S: at },
              expiresAt: gone(at),
            },
            ConditionExpression: 'attribute_not_exists(pk) OR #state = :waiting',
            ExpressionAttributeNames: { '#state': 'state' },
            ExpressionAttributeValues: { ':waiting': { S: 'waiting' } },
          }),
        ),
      ),

    async mark(id, state, mailId) {
      await client.send(
        new UpdateItemCommand({
          TableName: messages,
          Key: { pk: { S: `MSG#${id}` }, sk: { S: 'META' } },
          UpdateExpression: `SET #state = :state${mailId ? ', mailId = :mailId' : ''}`,
          ExpressionAttributeNames: { '#state': 'state' },
          ExpressionAttributeValues: {
            ':state': { S: state },
            ...(mailId ? { ':mailId': { S: mailId } } : {}),
          },
        }),
      );
    },

    async addLink({ id, n, url, countFrom }) {
      await client.send(
        new PutItemCommand({
          TableName: messages,
          Item: {
            pk: { S: `MSG#${id}` },
            sk: { S: `LINK#${n}` },
            url: { S: url },
            countFrom: { S: countFrom },
            expiresAt: gone(countFrom),
          },
        }),
      );
    },

    sentToday: async (day) => Number((await get(`COUNT#${day}`, 'SENT'))?.n?.N ?? 0),

    count: (day, cap) =>
      cap < 1
        ? Promise.resolve(false)
        : held(
            client.send(
              new UpdateItemCommand({
                TableName: messages,
                Key: { pk: { S: `COUNT#${day}` }, sk: { S: 'SENT' } },
                UpdateExpression: 'SET expiresAt = :gone ADD #n :one',
                ConditionExpression: 'attribute_not_exists(#n) OR #n < :cap',
                ExpressionAttributeNames: { '#n': 'n' },
                ExpressionAttributeValues: {
                  ':one': { N: '1' },
                  ':cap': { N: String(cap) },
                  ':gone': gone(`${day}T00:00:00Z`),
                },
              }),
            ),
          ),

    addNews: ({ kind, id, ...fields }) =>
      add({
        ...newsKey(kind, id),
        ...Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, { S: value }])),
      }),

    async news(kind, id) {
      const { pk, sk } = newsKey(kind, id);
      const item = await get(pk.S, sk.S);
      if (!item) return null;
      return {
        kind,
        id,
        title: item.title?.S ?? '',
        published: item.published?.S ?? '',
        state: item.state?.S ?? '',
        url: item.url?.S ?? '',
        excerpt: item.excerpt?.S ?? '',
      };
    },

    async markNews(kind, id, state) {
      await client.send(
        new UpdateItemCommand({
          TableName: messages,
          Key: newsKey(kind, id),
          UpdateExpression: 'SET #state = :state',
          ExpressionAttributeNames: { '#state': 'state' },
          ExpressionAttributeValues: { ':state': { S: state } },
        }),
      );
    },

    async lease() {
      const item = await get('SETTINGS', 'HUB');
      return item ? { channel: item.channel?.S ?? '', until: item.until?.S ?? '' } : null;
    },

    async saveLease({ channel, until }) {
      await client.send(
        new PutItemCommand({
          TableName: messages,
          Item: {
            pk: { S: 'SETTINGS' },
            sk: { S: 'HUB' },
            channel: { S: channel },
            until: { S: until },
          },
        }),
      );
    },
  };
}

/**
 * Something happened to a message: how often, and when first. An update makes the item when it is
 * not there, so nothing has to be read.
 * @param {Database} client @param {string} table @param {string} id @param {string} type @param {string} at @param {string} [why]
 */
async function addEvent(client, table, id, type, at, why = '') {
  await client.send(
    new UpdateItemCommand({
      TableName: table,
      Key: { pk: { S: `MSG#${id}` }, sk: { S: `EVENT#${type}` } },
      UpdateExpression:
        'SET firstAt = if_not_exists(firstAt, :at), lastAt = :at, why = :why, expiresAt = :gone ADD #n :one',
      ExpressionAttributeNames: { '#n': 'n' },
      ExpressionAttributeValues: {
        ':at': { S: at },
        ':why': { S: why },
        ':gone': gone(at),
        ':one': { N: '1' },
      },
    }),
  );
}

/** The first time, on the message itself, for the lists in the console. @param {Database} client @param {string} table @param {string} id @param {'deliveredAt' | 'bouncedAt' | 'spamAt' | 'rejectedAt' | 'clickedAt'} field @param {string} at */
const noteOnMessage = (client, table, id, field, at) =>
  held(
    client.send(
      new UpdateItemCommand({
        TableName: table,
        Key: { pk: { S: `MSG#${id}` }, sk: { S: 'META' } },
        UpdateExpression: 'SET #field = if_not_exists(#field, :at)',
        // An update would otherwise bring back a message that has expired.
        ConditionExpression: 'attribute_exists(pk)',
        ExpressionAttributeNames: { '#field': field },
        ExpressionAttributeValues: { ':at': { S: at } },
      }),
    ),
  );

/** The public function's store. @param {Database} client @param {string} table @returns {import('./public.mjs').Deps['store']} */
export const makePublicStore = (client, table) => ({
  async link(id, n) {
    const { Item } = await client.send(
      new GetItemCommand({
        TableName: table,
        Key: { pk: { S: `MSG#${id}` }, sk: { S: `LINK#${n}` } },
      }),
    );
    return Item?.url?.S ? { url: Item.url.S, countFrom: Item.countFrom?.S ?? '' } : null;
  },
  async click(id, n, by, at) {
    await addEvent(client, table, id, `${by === 'person' ? 'click' : 'robot'}-${n}`, at);
    if (by === 'person') await noteOnMessage(client, table, id, 'clickedAt', at);
  },
});

/** The store of the function that hears from SES. @param {Database} client @param {string} table */
export const makeEventStore = (client, table) => ({
  /** @param {string} id @param {'delivered' | 'bounced' | 'spam' | 'rejected'} outcome @param {string} at @param {string} why */
  async outcome(id, outcome, at, why) {
    await addEvent(client, table, id, outcome, at, why);
    await noteOnMessage(client, table, id, `${outcome}At`, at);
  },
  /** @param {string} person @param {string} why @param {string} at */
  async stop(person, why, at) {
    await client.send(
      new UpdateItemCommand({
        TableName: table,
        Key: { pk: { S: `PERSON#${person}` }, sk: { S: 'STOPPED' } },
        UpdateExpression: 'SET #at = if_not_exists(#at, :at), why = if_not_exists(why, :why)',
        ExpressionAttributeNames: { '#at': 'at' },
        ExpressionAttributeValues: { ':at': { S: at }, ':why': { S: why } },
      }),
    );
  },
});

/** @param {Client} client @param {Command} SendMessageBatchCommand @param {string} queueUrl */
export const makeQueue =
  (client, SendMessageBatchCommand, queueUrl) =>
  /** At most ten at once, which is what SQS takes. @param {Record<string, unknown>[]} jobs */
  async (jobs) => {
    if (jobs.length === 0) return;
    const { Failed = [] } = await client.send(
      new SendMessageBatchCommand({
        QueueUrl: queueUrl,
        Entries: jobs.map((job, index) => ({
          Id: String(index),
          MessageBody: JSON.stringify(job),
        })),
      }),
    );
    if (Failed.length > 0) throw new Error('The queue did not take every job.');
  };

/** @param {Client} client @param {Command} CreateScheduleCommand @param {{ group: string, roleArn: string, queueArn: string }} settings @returns {import('./core.mjs').Deps['setTimer']} */
export const makeTimers =
  (client, CreateScheduleCommand, { group, roleArn, queueArn }) =>
  async ({ name, at, job }) => {
    try {
      await client.send(
        new CreateScheduleCommand({
          Name: name,
          GroupName: group,
          ScheduleExpression: `at(${at.toISOString().slice(0, 19)})`,
          ScheduleExpressionTimezone: 'UTC',
          FlexibleTimeWindow: { Mode: 'OFF' },
          ActionAfterCompletion: 'DELETE',
          Target: { Arn: queueArn, RoleArn: roleArn, Input: JSON.stringify(job) },
        }),
      );
    } catch (error) {
      // The same job ran twice, and the timer is there already.
      if (errorName(error) !== 'ConflictException') throw error;
    }
  };

/** @param {Client} client @param {{ from: string, replyTo: string, configurationSet: string }} sender @returns {import('./core.mjs').Deps['sendMail']} */
export const makeMail =
  (client, { from, replyTo, configurationSet }) =>
  async ({ to, id, kind, subject, text, html, headers }) => {
    const { MessageId } = await client.send(
      new SendEmailCommand({
        FromEmailAddress: from,
        ReplyToAddresses: [replyTo],
        Destination: { ToAddresses: [to] },
        ConfigurationSetName: configurationSet,
        // They come back with every event, which is how a bounce finds its message.
        EmailTags: [
          { Name: 'msg', Value: id },
          { Name: 'kind', Value: kind },
        ],
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: 'UTF-8' },
            Body: {
              Text: { Data: text, Charset: 'UTF-8' },
              Html: { Data: html, Charset: 'UTF-8' },
            },
            Headers: Object.entries(headers).map(([Name, Value]) => ({ Name, Value })),
          },
        },
      }),
    );
    return MessageId ?? '';
  };

/** @param {Client} client @param {string} Name */
export const readKey = async (client, Name) =>
  /** @type {string} */ (
    (await client.send(new GetParameterCommand({ Name, WithDecryption: true }))).Parameter?.Value
  );

/** The key, made on the first run. Nobody ever sees it, and it is never replaced. @param {Client} client @param {string} Name */
export async function readOrMakeKey(client, Name) {
  try {
    return await readKey(client, Name);
  } catch (error) {
    if (errorName(error) !== 'ParameterNotFound') throw error;
  }
  try {
    await client.send(
      new PutParameterCommand({
        Name,
        Type: 'SecureString',
        Overwrite: false,
        Value: randomBytes(32).toString('base64url'),
        Description: 'Signs the links in emails and the calls from YouTube. Made by the worker.',
      }),
    );
  } catch (error) {
    if (errorName(error) !== 'ParameterAlreadyExists') throw error;
  }
  return readKey(client, Name);
}

/** How long the function remembers the blog's secret, or that there is none. */
const SECRET_KEPT = 5 * 60_000;
/** A shorter one could be guessed. */
const SECRET_LENGTH = 32;

/**
 * What the blog signs its calls with. The owner puts it there by hand, and until then the answer is
 * null and the blog is not listened to.
 * @param {Client} client @param {string} Name @param {() => Date} now
 */
export function makeSecret(client, Name, now) {
  /** @type {{ value: string | null, until: number } | undefined} */
  let kept;
  return async () => {
    if (kept && now().getTime() < kept.until) return kept.value;
    /** @type {string | null} */
    let value = null;
    try {
      value = await readKey(client, Name);
    } catch (error) {
      if (errorName(error) !== 'ParameterNotFound') throw error;
    }
    if (value !== null && value.length < SECRET_LENGTH) value = null;
    kept = { value, until: now().getTime() + SECRET_KEPT };
    return value;
  };
}
