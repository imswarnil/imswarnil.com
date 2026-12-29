/**
 * The community module: its rules together with the calls it makes, against a small table in
 * memory that understands the expressions aws.mjs uses. Every call is also remembered, and the
 * last test checks each one against the rights the construct really gives.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { App, Stack, Validations } from 'aws-cdk-lib';
import { HttpApi } from 'aws-cdk-lib/aws-apigatewayv2';
import { Template } from 'aws-cdk-lib/assertions';
import { AwsSolutionsChecks } from 'cdk-nag';
import { makeMail, makeSeen, makeStore } from '../functions/community/aws.mjs';
import {
  cleanName,
  cleanText,
  CONTACT_DAYS,
  decide,
  handle,
  LIMITS,
  pageKey,
  type Deps,
  type Message,
} from '../functions/community/core.mjs';
import { makeSession } from '../functions/community/session.mjs';
import { config } from '../lib/config';
import { Community } from '../lib/constructs/community';
import { SmallFunction } from '../lib/constructs/small-function';
import { identity, onlyResource, resourcesOfType, statements } from './helpers';

const SITE = 'https://site.example';
const API = '/api/v1/community';
const ANA = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';

// ---- a table in memory ---------------------------------------------------------------------

type Item = Record<string, any>;
const named = (name: string) => Object.assign(new Error(name), { name });
const plain = (value: any): any =>
  value === undefined ? undefined : 'N' in value ? Number(value.N) : Object.values(value)[0];

/** Which calls the visitors' and the owner's function made: checked against their rights below. */
const calls = { visitor: new Set<string>(), owner: new Set<string>(), accounts: new Set<string>() };

class Table {
  items = new Map<string, Item>();
  /** Refuse this many transactions first, as DynamoDB does when two touch the same item. */
  conflicts = 0;

  get(pk: string, sk: string) {
    return this.items.get(`${pk}|${sk}`);
  }
  /** Items whose partition starts like this. */
  all(start: string) {
    return [...this.items.values()].filter((item) => item.pk.S.startsWith(start));
  }

  private static id = (Key: Item) => `${Key.pk.S}|${Key.sk.S}`;

  private static holds(item: Item | undefined, input: any, expression?: string): boolean {
    if (!expression) return true;
    const names = input.ExpressionAttributeNames ?? {};
    const values = input.ExpressionAttributeValues ?? {};
    const of = (word: string) =>
      plain(word[0] === ':' ? values[word] : item?.[names[word] ?? word]);
    const term = (text: string): boolean => {
      const call = /^(\w+)\((\S+?)(?:, (\S+))?\)$/.exec(text);
      if (call?.[1] === 'attribute_exists') return of(call[2]) !== undefined;
      if (call?.[1] === 'attribute_not_exists') return of(call[2]) === undefined;
      if (call?.[1] === 'begins_with') return String(of(call[2])).startsWith(String(of(call[3])));
      const [left, sign, right] = text.split(' ');
      const [a, b] = [of(left), of(right)] as any[];
      if (a === undefined) return false;
      if (sign === '=') return a === b;
      if (sign === '<') return a < b;
      if (sign === '<>') return a !== b;
      throw new Error(`not understood: ${text}`);
    };
    return expression
      .split(' OR ')
      .some((part) => part.split(' AND ').every((text) => term(text.trim())));
  }

  private update(input: any) {
    const names = input.ExpressionAttributeNames ?? {};
    const values = input.ExpressionAttributeValues;
    const item = { ...(this.items.get(Table.id(input.Key)) ?? input.Key) };
    const [, set, add] = /^(?:SET (.*?))?(?: ?ADD (.*))?$/.exec(input.UpdateExpression)!;
    for (const part of set?.split(/, (?![^(]*\))/) ?? []) {
      const [name, value] = part.split(' = ');
      const real = names[name] ?? name;
      const first = /^if_not_exists\(\S+, (\S+)\)$/.exec(value);
      if (!first) item[real] = values[value];
      else item[real] ??= values[first[1]];
    }
    for (const part of add?.split(', ') ?? []) {
      const [name, value] = part.split(' ');
      const real = names[name] ?? name;
      item[real] = { N: String((plain(item[real]) ?? 0) + Number(values[value].N)) };
    }
    this.items.set(Table.id(input.Key), item);
  }

  private write(kind: string, input: any) {
    if (kind === 'Put') this.items.set(Table.id(input.Item), input.Item);
    if (kind === 'Delete') this.items.delete(Table.id(input.Key));
    if (kind === 'Update') this.update(input);
  }

  client(used: Set<string>): any {
    const note = (action: string, Key: Item) => used.add(`${action} ${Key.pk.S.split('#')[0]}`);
    return {
      send: async (command: any) => {
        const { input } = command;
        const what = command.constructor.name.replace('Command', '');
        // Let everything else that waits go first: that is what makes a race in these tests.
        await new Promise((resolve) => setImmediate(resolve));
        if (what === 'TransactWriteItems') {
          const writes = input.TransactItems.map((w: any) => Object.entries(w)[0]) as [
            string,
            any,
          ][];
          for (const [kind, w] of writes)
            note(kind === 'ConditionCheck' ? 'ConditionCheckItem' : `${kind}Item`, w.Key ?? w.Item);
          if (this.conflicts > 0) {
            this.conflicts -= 1;
            throw Object.assign(named('TransactionCanceledException'), {
              CancellationReasons: [{ Code: 'None' }, { Code: 'TransactionConflict' }],
            });
          }
          const held = writes.map(([, w]) =>
            Table.holds(this.items.get(Table.id(w.Key ?? w.Item)), w, w.ConditionExpression),
          );
          if (held.includes(false))
            throw Object.assign(named('TransactionCanceledException'), {
              CancellationReasons: held.map((ok) => ({
                Code: ok ? 'None' : 'ConditionalCheckFailed',
              })),
            });
          for (const [kind, w] of writes) this.write(kind, w);
          return {};
        }
        if (what === 'BatchGetItem') {
          const [[table, { Keys }]] = Object.entries<any>(input.RequestItems);
          for (const Key of Keys) note(what, Key);
          const found = Keys.map((Key: Item) => this.items.get(Table.id(Key))).filter(Boolean);
          return { Responses: { [table]: found } };
        }
        if (what === 'Query') {
          const pk = input.ExpressionAttributeValues[':pk'];
          note(what, { pk });
          let found = [...this.items.values()]
            .filter((item) => Table.holds(item, input, input.KeyConditionExpression))
            .sort((a, b) => (a.sk.S < b.sk.S ? -1 : 1));
          if (input.ScanIndexForward === false) found.reverse();
          const from = input.ExclusiveStartKey?.sk.S;
          if (from)
            found = found.filter(({ sk }) =>
              input.ScanIndexForward === false ? sk.S < from : sk.S > from,
            );
          const looked = found.slice(0, input.Limit ?? 1000);
          const last = looked.at(-1);
          return {
            Items: looked.filter((item) => Table.holds(item, input, input.FilterExpression)),
            LastEvaluatedKey: found.length > looked.length ? { pk, sk: last!.sk } : undefined,
          };
        }
        note(what, input.Key);
        const old = this.items.get(Table.id(input.Key));
        if (what === 'GetItem') return { Item: old };
        if (!Table.holds(old, input, input.ConditionExpression))
          throw named('ConditionalCheckFailedException');
        this.write(what.replace('Item', ''), input);
        return { Attributes: old };
      },
    };
  }
}

// ---- the world around it -------------------------------------------------------------------

function world({ mailFails = false } = {}) {
  const table = new Table();
  const sent: Message[] = [];
  const logged: string[] = [];
  let time = Date.parse('2026-12-29T10:00:00.000Z');
  const people: Record<string, { id: string; email: string }> = {
    ana: { id: ANA, email: 'ana@example.com' },
    ben: { id: BEN, email: 'ben@example.com' },
  };
  const common = {
    mail: {
      async send(message: Message) {
        if (mailFails) throw new Error(`refused: ${message.to}`);
        sent.push(message);
      },
    },
    settings: {
      siteName: 'site.example',
      siteAddress: SITE,
      contactAddress: 'contact@site.example',
      authorName: 'A. Writer',
      consoleAddress: 'https://admin.site.example/',
    },
    now: () => new Date((time += 1000)),
    log: (event: string, fields?: object) => void logged.push(JSON.stringify({ event, ...fields })),
  };
  const quick = async () => {};
  const deps: Deps = {
    ...common,
    store: makeStore(table.client(calls.visitor), 'community', quick),
    session: {
      async whoIs({ headers }) {
        const who = people[/as=(\w+)/.exec(headers.cookie ?? '')?.[1] ?? ''];
        return who ? { who, cookies: [] } : null;
      },
    },
  };
  const desk = {
    ...common,
    store: makeStore(table.client(calls.owner), 'community', quick),
  };
  const ask = async (
    method: string,
    address: string,
    { data, form, as, cookie, headers = {}, body }: any = {},
  ) => {
    const url = new URL(address.startsWith('/') ? address : `${API}/${address}`, SITE);
    const answer = await handle(
      {
        method,
        path: url.pathname,
        query: url.searchParams,
        headers: {
          'sec-fetch-site': 'same-origin',
          'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json',
          cookie: cookie ?? (as && `as=${as}`),
          ...headers,
        },
        body: body ?? (form ? new URLSearchParams(form).toString() : JSON.stringify(data ?? {})),
      },
      deps,
    );
    const isJson = answer.headers['content-type'] === 'application/json';
    return { ...answer, data: isJson ? JSON.parse(answer.body) : undefined };
  };
  const post = (address: string, data: object, as?: string) => ask('POST', address, { data, as });
  const comment = async (as: string, more: object = {}) => {
    const answer = await post(
      'comments',
      { page: 'videos/one', name: 'Ana', text: 'Hi', ...more },
      as,
    );
    assert.equal(answer.status, 200, answer.body);
    return answer.data.comment.id as string;
  };
  const order = (action: string, id: string, page = 'videos/one') =>
    decide({ action, page, id }, desk);
  const list = async (query = 'page=videos/one') => (await ask('GET', `comments?${query}`)).data;
  const later = (days: number) => void (time += days * 86_400_000);
  return { table, sent, logged, deps, desk, ask, post, comment, order, list, later, people };
}

// ---- comments ------------------------------------------------------------------------------

test('a comment waits: only its writer sees it, until the owner approves it', async () => {
  const w = world();
  const id = await w.comment('ana', { text: ' <b>Hi</b> & bye ' });
  assert.deepEqual((await w.list()).comments, []);
  const mine = await w.ask('GET', 'mine?page=videos/one', { as: 'ana' });
  assert.equal(mine.data.comments[0].state, 'waiting');
  assert.deepEqual((await w.ask('GET', 'mine?page=videos/one', { as: 'ben' })).data.comments, []);
  assert.equal((await w.ask('GET', 'mine?page=videos/one')).data.ok, false);

  assert.deepEqual(await w.order('approve', id), { ok: true, changed: true, mails: 1 });
  const answer = await w.ask('GET', 'comments?page=videos/one');
  assert.equal(answer.data.comments[0].text, '<b>Hi</b> & bye', 'kept as it was written');
  assert.ok(!/[<>&]/.test(answer.body), 'and escaped on the way out');
  assert.ok(!answer.body.includes(ANA) && !answer.body.includes('ana@'));
  assert.equal(answer.headers['cache-control'], 'public, max-age=60');
  assert.deepEqual(answer.cookies, []);

  await w.order('hide', id);
  assert.deepEqual((await w.list()).comments, []);
});

test('comments need an account, a name that is no address, a text and a real page', async () => {
  const w = world();
  const good = { page: 'videos/one', name: 'Ana', text: 'Hi' };
  const refused = async (data: object, as?: string) =>
    (await w.post('comments', { ...good, ...data }, as)).data.error;
  assert.equal(await refused({}), 'signin');
  assert.equal((await w.post('comments', good)).status, 401);
  assert.equal(await refused({ name: 'ana@example.com' }, 'ana'), 'name');
  assert.equal(await refused({ text: ' \u200d ' }, 'ana'), 'text');
  assert.equal(await refused({ text: 'x'.repeat(2001) }, 'ana'), 'text');
  assert.equal(await refused({ page: '../x' }, 'ana'), 'page');
  assert.equal(await refused({ parent: 'x' }, 'ana'), 'parent');
  assert.equal(w.table.items.size, 0);
});

test('names, texts and page keys', () => {
  for (const good of ['Ana', 'J.R. Smith', 'स्वर्णिल सिंघई', "O'Neil", 'Ana 2'])
    assert.equal(cleanName(good), good);
  for (const bad of ['a@b.co', 'evil.com', 'www.evil.com', '<b>', '', ' ', 'x'.repeat(41), 7])
    assert.equal(cleanName(bad), null, String(bad));
  assert.equal(cleanText('a\r\nb\u0000\u202e\n\n\n\nc', 100), 'a\nb\n\nc');
  assert.equal(cleanText('a\ud800b', 100), 'ab');
  assert.equal(cleanText('👩‍💻', 100), '👩‍💻', 'joiners stay');
  for (const good of ['home', 'blog/my-post', 'guestbook']) assert.equal(pageKey(good), good);
  for (const bad of ['', '/a', 'a/', 'a//b', 'A', 'a#b', 'a b', '..', 'x'.repeat(121), null])
    assert.equal(pageKey(bad), null, String(bad));
});

test('a reply goes one level deep, and only to a comment that is shown', async () => {
  const w = world();
  const id = await w.comment('ana');
  const reply = (parent: string, page = 'videos/one') =>
    w.post('comments', { page, name: 'Ben', text: 'Yes', parent }, 'ben');
  assert.equal((await reply(id)).data.error, 'parent', 'still waiting');
  await w.order('approve', id);
  assert.equal((await reply(id, 'videos/two')).data.error, 'parent', 'another page');
  const answer = (await reply(id)).data.comment.id;
  await w.order('approve', answer);
  assert.equal((await reply(answer)).data.error, 'parent', 'a reply to a reply');
  const { comments } = await w.list();
  assert.deepEqual(
    comments.map((c: any) => [c.id, c.parent]),
    [
      [id, null],
      [answer, id],
    ],
  );
});

test('people delete their own comments and nobody else’s', async () => {
  const w = world();
  const id = await w.comment('ana');
  const drop = (as?: string) => w.post('comments/delete', { page: 'videos/one', id }, as);
  assert.equal((await drop()).data.error, 'signin');
  assert.deepEqual((await drop('ben')).data, { ok: false, error: 'gone' });
  assert.equal(w.table.all('PAGE#').length, 1);
  assert.equal((await drop('ana')).data.ok, true);
  assert.equal(w.table.all('PAGE#').length, 0);
  assert.equal((await drop('ana')).data.error, 'gone', 'the same answer as for somebody else’s');
  assert.equal((await w.order('approve', id)).changed, false, 'approving does not bring it back');
  assert.equal(w.table.all('PAGE#').length, 0);
});

test('a long page comes in parts, in both directions, with nothing lost or twice', async () => {
  const w = world();
  const ids: string[] = [];
  for (let i = 0; i < 130; i += 1) {
    const at = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
    const id = `${at}~${String(i).padStart(16, '0')}`;
    const shown = i % 10 !== 0;
    if (shown) ids.push(id);
    w.table.items.set(`PAGE#long|${id}`, {
      pk: { S: 'PAGE#long' },
      sk: { S: `COMMENT#${id.replace('~', '#')}` },
      state: { S: shown ? 'comment#shown' : 'comment#waiting' },
      at: { S: at },
      name: { S: 'A' },
      text: { S: 'x' },
    });
  }
  for (const order of ['old', 'new']) {
    const got: string[] = [];
    let after = '';
    for (let i = 0; i < 9; i += 1) {
      const part = await w.list(`page=long&order=${order}${after}`);
      assert.ok(part.comments.length <= 50);
      got.push(...part.comments.map((c: any) => c.id));
      if (!part.next) break;
      after = `&after=${encodeURIComponent(part.next)}`;
    }
    assert.deepEqual(got, order === 'old' ? ids : [...ids].reverse());
  }
  assert.equal((await w.ask('GET', 'comments?page=long&after=x')).status, 400);
});

test('one person’s day has a ceiling, and the next day is a new one', async () => {
  const w = world();
  for (let i = 0; i < LIMITS.commentsPerPerson; i += 1) await w.comment('ana');
  const over = await w.post('comments', { page: 'a', name: 'Ana', text: 'Hi' }, 'ana');
  assert.deepEqual([over.status, over.data.error], [429, 'limit']);
  await w.comment('ben');
  w.later(1);
  await w.comment('ana');
});

// ---- emails about comments -----------------------------------------------------------------

test('approving writes to the writer once, and to whoever was replied to', async () => {
  const w = world();
  const first = await w.comment('ana');
  await w.order('approve', first);
  const reply = await w.comment('ben', { name: 'Ben', parent: first });
  w.sent.length = 0;
  assert.equal((await w.order('approve', reply)).mails, 2);
  assert.deepEqual(
    w.sent.map((m) => [m.to, m.subject]),
    [
      ['ben@example.com', 'Thank you for your comment'],
      ['ana@example.com', 'Somebody replied to your comment'],
    ],
  );
  assert.ok(w.sent[1].text.includes(`${SITE}/videos/one/#comment-${reply.split('~')[1]}`));
  assert.deepEqual(await w.order('approve', reply), { ok: true, changed: false, mails: 0 });
  await w.order('hide', reply);
  assert.equal((await w.order('approve', reply)).mails, 0, 'showing it again sends nothing');

  const own = await w.comment('ana', { parent: first });
  assert.equal((await w.order('approve', own)).mails, 1, 'nobody is told about their own reply');
});

test('the way out in the email: opening shows a button, pressing works, a wrong key does not', async () => {
  const w = world();
  await w.order('approve', await w.comment('ana'));
  const mail = w.sent.at(-1)!;
  const link = mail.headers['List-Unsubscribe'].slice(1, -1);
  assert.equal(mail.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  const profile = () => w.table.get(`PERSON#${ANA}`, 'PROFILE')!;
  const address = link.slice(SITE.length);

  const page = await w.ask('GET', address);
  assert.equal(page.status, 200);
  assert.equal(profile().mailsOff, undefined);
  const style = /<style>([\s\S]*?)<\/style>/.exec(page.body)![1];
  const hash = createHash('sha256').update(style).digest('base64');
  assert.ok(page.headers['content-security-policy'].includes(`'sha256-${hash}'`));

  // From a mail program: no cookie, and not from this site.
  const press = (to: string) =>
    w.ask('POST', to, {
      body: 'List-Unsubscribe=One-Click',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
  const wrong = await press(address.replace(/t=.*/, `t=${'x'.repeat(32)}`));
  assert.equal(profile().mailsOff, undefined);
  const right = await press(address);
  assert.equal(wrong.body, right.body, 'the answer does not say whether the key was right');
  assert.equal(profile().mailsOff.BOOL, true);
  assert.equal((await press(address.replace(/&t=.*/, ''))).status, 400);

  assert.equal((await w.order('approve', await w.comment('ana'))).mails, 0);
  await w.post('emails', { emails: 'on' }, 'ana');
  assert.equal((await w.ask('GET', 'mine', { as: 'ana' })).data.emails, true);
  assert.equal((await w.order('approve', await w.comment('ana'))).mails, 1);
  assert.equal((await w.post('emails', { emails: 'off' })).status, 401);
});

test('an email that fails loses nothing, and no log line says who, or what they wrote', async () => {
  const w = world({ mailFails: true });
  const id = await w.comment('ana', { text: 'secret words' });
  assert.deepEqual(await w.order('approve', id), { ok: true, changed: true, mails: 0 });
  await w.post('contact', { name: 'Cy', email: 'cy@example.com', text: 'secret words' });
  await decide({ action: 'forget', person: ANA }, w.desk);
  const log = w.logged.join('\n');
  assert.match(log, /mail_failed/);
  assert.ok(!/@|secret|Ana|Cy|1111/.test(log), log);
});

// ---- reactions -----------------------------------------------------------------------------

const cookieOf = (answer: { cookies: string[] }) => answer.cookies[0]?.split(';')[0];

test('one reaction for each browser: set, changed, taken back, totals right each time', async () => {
  const w = world();
  const react = (reaction: string, cookie?: string) =>
    w.ask('POST', 'reactions', { data: { page: 'a', reaction }, cookie });
  const first = await react('like');
  assert.match(
    first.cookies[0],
    /^__Host-visitor=[\w-]{22}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/,
  );
  const cookie = cookieOf(first);
  const told = async (reaction: string) => {
    const { like, dislike, yours } = (await react(reaction, cookie)).data;
    return [like, dislike, yours];
  };
  assert.deepEqual(await told('like'), [1, 0, 'like'], 'twice counts once');
  assert.deepEqual(await told('dislike'), [0, 1, 'dislike']);
  assert.deepEqual((await react('like')).data.like, 1);
  assert.deepEqual(await told('none'), [1, 0, 'none']);
  assert.deepEqual(await told('none'), [1, 0, 'none']);
  assert.equal((await react('love', cookie)).status, 400);

  // Looking sets no cookie, and the table does not hold the one from the browser.
  const look = await w.ask('GET', 'reactions?page=a');
  assert.deepEqual([look.data.like, look.data.yours, look.cookies], [1, 'none', []]);
  assert.ok(!JSON.stringify([...w.table.items]).includes(cookie!.split('=')[1]));
});

test('many at once, in every order: the totals are what the reactions add up to', async () => {
  const w = world();
  const browsers = Array.from({ length: 6 }, (_, i) => `__Host-visitor=${'abcdef'[i].repeat(22)}`);
  const kinds = ['like', 'dislike', 'none'];
  const presses = Array.from({ length: 90 }, (_, i) =>
    w.ask('POST', 'reactions', {
      data: { page: 'a', reaction: kinds[(i * 7 + (i >> 2)) % 3] },
      cookie: browsers[i % browsers.length],
    }),
  );
  w.table.conflicts = 20;
  const answers = await Promise.all(presses);
  // Somebody may be told to try again. Nobody may be counted wrongly.
  assert.ok(answers.every(({ status }) => status === 200 || status === 429));
  const kept = w.table.all('PAGE#a').filter((item) => item.sk.S.startsWith('REACTION#'));
  const totals = w.table.get('PAGE#a', 'TOTALS')!;
  for (const kind of ['like', 'dislike'])
    assert.equal(Number(totals[kind].N), kept.filter((item) => item.kind.S === kind).length, kind);
});

test('a write that keeps meeting others gives up and changes nothing', async () => {
  const w = world();
  w.table.conflicts = 100;
  const answer = await w.post('reactions', { page: 'a', reaction: 'like' });
  assert.equal(answer.status, 500);
  assert.equal(w.table.all('PAGE#').length, 0);
});

test('reactions have a ceiling for each page', async () => {
  const w = world();
  const day = '2026-12-29';
  const n = { N: String(LIMITS.reactionsPerPage) };
  w.table.items.set(`COUNT#react#a#${day}|META`, { n });
  assert.equal((await w.post('reactions', { page: 'a', reaction: 'like' })).status, 429);
  assert.equal((await w.post('reactions', { page: 'b', reaction: 'like' })).status, 200);
});

// ---- feedback, guestbook, contact ----------------------------------------------------------

test('feedback and suggestions need no account', async () => {
  const w = world();
  assert.equal((await w.post('feedback', { text: 'Nice' })).data.ok, true);
  assert.equal(
    (await w.post('feedback', { kind: 'suggestion', text: 'More', page: 'a' })).status,
    200,
  );
  assert.equal((await w.post('feedback', { kind: 'other', text: 'x' })).data.error, 'kind');
  const kept = w.table.all('FEEDBACK#');
  assert.deepEqual(
    kept.map((item) => [item.state.S, item.kind.S]),
    [
      ['feedback#new', 'feedback'],
      ['feedback#new', 'suggestion'],
    ],
  );
  const order = { action: 'finish', kind: 'feedback', id: kept[0].id.S };
  assert.deepEqual(await decide(order, w.desk), { ok: true, changed: true });
  assert.deepEqual(await decide(order, w.desk), { ok: true, changed: false });
});

test('the guestbook is a page like any other, and works as a plain form', async () => {
  const w = world();
  const form = { name: 'Ana', text: 'I was here', website: '' };
  const out = await w.ask('POST', 'guestbook', { form });
  assert.equal(out.headers.location, `${API}/done?what=signin`);
  const answer = await w.ask('POST', 'guestbook', { form, as: 'ana' });
  assert.deepEqual([answer.status, answer.headers.location], [303, `${API}/done?what=waiting`]);
  assert.equal(w.table.all('PAGE#guestbook').length, 1);
  for (const what of ['waiting', 'signin', 'sent', 'limit', 'page']) {
    const page = await w.ask('GET', `done?what=${what}`);
    assert.match(page.headers['content-type'], /^text\/html/);
  }
  assert.equal((await w.ask('GET', 'done?what=constructor')).status, 404);
});

test('a contact message is kept for a year, the owner gets it whole and can reply', async () => {
  const w = world();
  const form = { name: 'Cy', email: 'cy@example.com', text: 'Hello <b>there</b>' };
  const answer = await w.ask('POST', 'contact', { form });
  assert.equal(answer.headers.location, `${API}/done?what=sent`);
  const [kept] = w.table.all('CONTACT#');
  assert.equal(kept.state.S, 'contact#new');
  const days = (Number(kept.expiresAt.N) * 1000 - Date.parse(kept.at.S)) / 86_400_000;
  assert.equal(Math.round(days), CONTACT_DAYS);
  const [notice, receipt] = w.sent;
  const order = { action: 'finish', kind: 'contact', id: kept.id.S };
  assert.deepEqual(await decide(order, w.desk), { ok: true, changed: true });
  assert.deepEqual([notice.to, notice.replyTo], ['contact@site.example', 'cy@example.com']);
  assert.ok(notice.html.includes('Hello &lt;b&gt;there'));
  assert.equal(receipt.to, 'cy@example.com');
  assert.ok(!/Cy|Hello/.test(receipt.text + receipt.html), 'repeats nothing that was typed');
});

test('the form cannot be used to bother somebody, and always answers the same', async () => {
  const w = world();
  const write = (email: string, text = 'x') => w.post('contact', { name: 'Cy', email, text });
  const answers = [await write('cy@example.com', 'a'), await write('CY@example.com', 'b')];
  assert.equal(answers[0].body, answers[1].body);
  const receipts = () => w.sent.filter((m) => m.subject === 'Your message arrived').length;
  assert.equal(receipts(), 1, 'once a month for one address');
  for (let i = 0; i < LIMITS.receipts + 5; i += 1)
    assert.equal((await write(`p${i}@example.com`)).body, answers[0].body);
  assert.equal(receipts(), LIMITS.receipts);
  assert.equal(
    w.sent.filter((m) => m.to === 'contact@site.example').length,
    LIMITS.notices,
    'the owner’s mailbox has a ceiling too',
  );
  assert.equal(w.table.all('CONTACT#').length, LIMITS.receipts + 7, 'every message is kept');
});

test('robots, other sites, wrong types and too much text leave nothing behind', async () => {
  const w = world();
  const data = { name: 'Cy', email: 'cy@example.com', text: 'x' };
  assert.equal((await w.post('contact', { ...data, website: 'x' })).data.ok, true);
  for (const headers of [
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': 'none' },
    { 'sec-fetch-site': undefined },
    { 'sec-fetch-site': undefined, origin: 'https://evil.example' },
    { 'content-type': 'text/plain' },
  ])
    assert.equal((await w.ask('POST', 'contact', { data, headers })).status, 400);
  assert.equal((await w.post('contact', { ...data, text: 'x'.repeat(50_000) })).status, 400);
  assert.equal((await w.ask('POST', 'contact', { body: '[1]' })).status, 400);
  assert.equal(w.table.items.size, 0);
  // An old browser says only its origin.
  const headers = { 'sec-fetch-site': undefined, origin: SITE };
  assert.equal((await w.ask('POST', 'contact', { data, headers })).status, 200);
  assert.equal((await w.ask('GET', 'contact')).status, 404);
  assert.equal((await w.ask('PUT', 'contact', { data })).status, 405);
  assert.equal((await w.ask('POST', '/api/v1/other', { data })).status, 404);
});

// ---- people --------------------------------------------------------------------------------

test('forgetting a person deletes all they wrote and nothing of anybody else', async () => {
  const w = world();
  const first = await w.comment('ana');
  await w.comment('ana', { page: 'guestbook' });
  await w.order('approve', first);
  await w.comment('ben', { name: 'Ben', parent: first });
  await w.post('contact', { name: 'Ana', email: 'Ana@Example.com', text: 'x' });
  await w.post('contact', { name: 'Ben', email: 'ben@example.com', text: 'x' });

  const gone = await decide({ action: 'forget', person: ANA }, w.desk);
  assert.deepEqual(gone, { ok: true, comments: 2, contacts: 1 });
  const left = JSON.stringify(
    [...w.table.items.values()].filter((item) => !item.pk.S?.startsWith('COUNT#')),
  );
  assert.ok(!left.includes(ANA) && !/ana@/i.test(left));
  assert.equal(w.table.all('PAGE#').length, 1);
  assert.equal(w.table.all('CONTACT#').length, 1);
  assert.ok(w.table.get(`PERSON#${BEN}`, 'PROFILE'));
  assert.deepEqual(await decide({ action: 'forget', person: ANA }, w.desk), {
    ok: true,
    comments: 0,
    contacts: 0,
  });
});

test('an order that is not whole does nothing', async () => {
  const w = world();
  for (const order of [
    {},
    { action: 'approve', page: 'a', id: 'x' },
    { action: 'forget', person: '' },
    { action: 'forget', person: ANA, email: 'nonsense' },
    { action: 'finish', kind: 'comment', id: '2026-12-29T10:00:00.000Z~0123456789abcdef' },
  ])
    assert.deepEqual(await decide(order, w.desk), { ok: false, error: 'order' });
  assert.equal(w.table.items.size, 0);
});

const tokenFor = (claims: object) =>
  `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`;

test('last active is one day in one place, and never in the way', async () => {
  const table = new Table();
  const logged: string[] = [];
  const seen = makeSeen(table.client(calls.accounts), 'community', (event) => logged.push(event));
  await Promise.all([seen(tokenFor({ sub: ANA })), seen(tokenFor({ sub: ANA }))]);
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(table.get(`PERSON#${ANA}`, 'PROFILE'), {
    pk: { S: `PERSON#${ANA}` },
    sk: { S: 'PROFILE' },
    lastActive: { S: today },
  });
  await seen('nonsense');
  assert.equal(table.items.size, 1);
  const broken: any = {
    async send() {
      throw new Error('down');
    },
  };
  await makeSeen(broken, 'community', (event) => logged.push(event))(tokenFor({ sub: ANA }));
  assert.deepEqual(logged, ['active_failed']);
});

test('a session counts only with this pool’s token and a proven address, and is renewed', async () => {
  const pool = { clientId: 'c', issuer: 'https://pool' };
  const good = tokenFor({ iss: pool.issuer, client_id: 'c', token_use: 'access' });
  let verified = 'true';
  let asked = 0;
  const client: any = {
    async send(command: any) {
      if (command.constructor.name === 'InitiateAuthCommand')
        return { AuthenticationResult: { AccessToken: good } };
      asked += 1;
      return {
        UserAttributes: [
          { Name: 'sub', Value: ANA },
          { Name: 'email', Value: 'ana@example.com' },
          { Name: 'email_verified', Value: verified },
        ],
      };
    },
  };
  const session = makeSession(client, pool);
  const who = (cookie: string) =>
    session.whoIs({
      headers: { cookie },
      method: '',
      path: '',
      query: new URLSearchParams(),
      body: '',
    });
  assert.equal(await who(''), null);
  const other = tokenFor({ iss: 'https://other', client_id: 'c', token_use: 'access' });
  assert.equal(await who(`__Host-access=${other}`), null);
  assert.equal(asked, 0);
  assert.deepEqual(await who(`a=b; __Host-access=${good}`), {
    who: { id: ANA, email: 'ana@example.com' },
    cookies: [],
  });
  const renewed = await who('__Host-access=old; __Host-refresh=R');
  assert.match(renewed!.cookies[0], /^__Host-access=x\..*; HttpOnly; SameSite=Lax; Secure$/);
  verified = 'false';
  assert.equal(await who(`__Host-access=${good}`), null, 'an address changed but not proven');
});

test('the mail service is told where answers go', async () => {
  const asked: any[] = [];
  const client: any = { send: async (command: any) => void asked.push(command.input) };
  const mail = makeMail(client, { from: 'A <no-reply@x.co>', replyTo: 'contact@x.co' });
  const message = { to: 'a@b.co', subject: 's', text: 't', html: 'h', headers: {} };
  await mail.send(message);
  await mail.send({ ...message, replyTo: 'cy@example.com' });
  assert.deepEqual(
    asked.map((input) => input.ReplyToAddresses),
    [['contact@x.co'], ['cy@example.com']],
  );
});

test('the emails: plain words, escaped, nothing that tracks', async () => {
  const w = world();
  await w.order('approve', await w.comment('ana'));
  await w.post('contact', { name: 'Cy', email: 'cy@example.com', text: 'x' });
  assert.equal(w.sent.length, 4);
  for (const mail of w.sent) {
    assert.ok(!/<img|<script|http:\/\//.test(mail.html));
    assert.ok(!/[–—!]/.test(mail.text), 'no dashes and no exclamation marks');
  }
});

// ---- the construct -------------------------------------------------------------------------

function stackWith(stage: 'prod' | 'staging') {
  const app = new App();
  const stack = new Stack(app, 'Test', {
    env: { account: identity.accountId, region: identity.region },
  });
  const httpApi = new HttpApi(stack, 'Api', { createDefaultStage: false });
  // AppStack says the same for the real one.
  Validations.of(httpApi).acknowledge({ id: 'AwsSolutions-APIG4', reason: 'As in AppStack.' });
  const community = new Community(stack, 'Community', {
    identity,
    config,
    stage,
    siteAddress: SITE,
    httpApi,
    userPool: { clientId: 'c', issuer: 'https://pool' },
  });
  const accounts = new SmallFunction(stack, 'Accounts', {
    identity,
    stage,
    name: 'accounts',
    handler: 'accounts/api.handler',
    description: 'A stand-in.',
    timeout: community.api.fn.timeout!,
    environment: {},
  });
  community.letNoteLastActive(accounts.role);
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
  return { app, template: Template.fromStack(stack) };
}

test('the table is kept, limited, and only its index is made for lists', () => {
  const { app, template } = stackWith('prod');
  assert.doesNotThrow(() => app.synth(), 'the security checks pass');
  const table = onlyResource(template, 'AWS::DynamoDB::Table');
  const p = table.Properties;
  assert.equal(p.TableName, 'imswarnil-community');
  assert.equal(p.BillingMode, 'PAY_PER_REQUEST');
  assert.equal(p.DeletionProtectionEnabled, true);
  assert.equal(p.PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled, true);
  assert.equal(p.TimeToLiveSpecification.AttributeName, 'expiresAt');
  assert.ok(p.OnDemandThroughput.MaxWriteRequestUnits > 0);
  assert.equal(table.DeletionPolicy, 'Retain');
  assert.deepEqual(
    p.GlobalSecondaryIndexes.map((index: any) => [
      index.IndexName,
      ...index.KeySchema.map((k: any) => k.AttributeName),
    ]),
    [['byState', 'state', 'at']],
  );
  assert.deepEqual(
    resourcesOfType(template, 'AWS::ApiGatewayV2::Route').map((r) => r.Properties.RouteKey),
    ['ANY /api/v1/community/{proxy+}'],
  );
  assert.equal(resourcesOfType(template, 'AWS::Lambda::EventSourceMapping').length, 0);
  const staging = onlyResource(stackWith('staging').template, 'AWS::DynamoDB::Table');
  assert.equal(staging.Properties.TableName, 'imswarnil-community-staging');
});

test('each function has exactly the rights its calls need, and no more', () => {
  const { template } = stackWith('prod');
  const rightsOf = (role: string) =>
    resourcesOfType(template, 'AWS::IAM::Policy')
      .filter((p) => JSON.stringify(p.Properties.Roles).includes(role))
      .flatMap((p) => statements(p.Properties.PolicyDocument));
  for (const [who, role] of [
    ['visitor', 'CommunityApiRole'],
    ['owner', 'CommunityDeskRole'],
    ['accounts', 'AccountsRole'],
  ] as const) {
    const given = new Set<string>();
    for (const s of rightsOf(role)) {
      for (const action of [s.Action].flat()) {
        assert.ok(!/\*|Scan/.test(action), action);
        if (!action.startsWith('dynamodb:')) continue;
        assert.ok(!JSON.stringify(s.Resource).includes('index'));
        assert.deepEqual(s.Condition.Null, { 'dynamodb:LeadingKeys': 'false' });
        for (const kind of [s.Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys']].flat())
          given.add(`${action.slice('dynamodb:'.length)} ${kind.replace('#*', '')}`);
      }
    }
    // What the tests above made it do. A right nobody used would show up here as well.
    assert.deepEqual([...given].sort(), [...calls[who]].sort(), who);
  }
  const mail = rightsOf('CommunityApiRole').find((s) => s.Action === 'ses:SendEmail');
  assert.deepEqual(mail.Condition, {
    StringEquals: { 'ses:FromAddress': 'no-reply@imswarnil.com' },
  });
  assert.ok(!rightsOf('AccountsRole').some((s) => s.Action === 'ses:SendEmail'));
});
