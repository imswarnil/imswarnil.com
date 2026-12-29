import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Template } from 'aws-cdk-lib/assertions';
import { toRequest } from '../functions/newsletter/api.mjs';
import { makeMail, makeStore } from '../functions/newsletter/aws.mjs';
import { cleanAddress, handle, isPushEndpoint, type Deps } from '../functions/newsletter/core.mjs';
import { welcomeEmail } from '../functions/newsletter/email.mjs';
import { checkMessage, sendToAll } from '../functions/newsletter/push.mjs';
import { generateVapidKeys } from '../functions/newsletter/webpush.mjs';
import { config as realConfig } from '../lib/config';
import { build, identity, onlyResource, resourcesOfType, statements } from './helpers';

const SITE = 'https://site.example';
const PUSH_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';

/** The rules with a list in memory instead of a table. */
function world(overrides: Partial<Deps['settings']> = {}, sendFails = false) {
  const people = new Map<string, { email: string; token: string; welcomed?: string }>();
  const browsers = new Map<string, unknown>();
  const counts = new Map<string, number>();
  const sent: any[] = [];
  const logged: string[] = [];
  const deps: Deps = {
    store: {
      async addSubscriber({ id, email, token }) {
        if (people.has(id)) return false;
        people.set(id, { email, token });
        return true;
      },
      async markWelcomed(id, at) {
        const person = people.get(id);
        if (person) person.welcomed = at;
      },
      async removeSubscriber(id, token) {
        return people.get(id)?.token === token && people.delete(id);
      },
      async count(kind, day, cap) {
        const key = `${kind}#${day}`;
        const n = counts.get(key) ?? 0;
        if (n >= cap) return false;
        counts.set(key, n + 1);
        return true;
      },
      async addPush(item) {
        browsers.set(item.id, item);
      },
      async removePush(id) {
        browsers.delete(id);
      },
    },
    mail: {
      async send(message) {
        if (sendFails) throw new Error(`refused: ${message.to}`);
        sent.push(message);
      },
    },
    settings: {
      authorName: 'A. Writer',
      siteName: 'site.example',
      contactAddress: 'contact@site.example',
      siteAddress: SITE,
      welcomeCapPerDay: 2,
      pushCapPerDay: 2,
      pushEnabled: true,
      ...overrides,
    },
    now: () => new Date('2026-12-29T10:00:00Z'),
    log: (event, fields) => void logged.push(JSON.stringify({ event, ...fields })),
  };
  const form = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
    handle(
      {
        method: 'POST',
        path: '/api/v1/subscribe/',
        query: new URLSearchParams(),
        headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
        body: new URLSearchParams(fields).toString(),
      },
      deps,
    );
  const ask = (method: string, address: string, body = '', type?: string) => {
    const url = new URL(address, SITE);
    return handle(
      {
        method,
        path: url.pathname,
        query: url.searchParams,
        headers: type ? { 'content-type': type } : {},
        body,
      },
      deps,
    );
  };
  return { deps, people, browsers, sent, logged, form, ask };
}

const linkIn = (message: any): string => message.headers['List-Unsubscribe'].slice(1, -1);

test('an address is kept and gets one welcome email, with nothing to confirm', async () => {
  const w = world();
  const answer = await w.form({ email: ' Person@Example.com ', website: '' });
  assert.equal(answer.status, 303);
  assert.equal(answer.headers.location, '/subscribed/');
  assert.equal(w.people.size, 1);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].to, 'Person@example.com');
  assert.ok([...w.people.values()][0].welcomed);
});

test('the same address again, in any case, gets the same answer and no second email', async () => {
  const w = world();
  const first = await w.form({ email: 'person@example.com' });
  const second = await w.form({ email: 'PERSON@EXAMPLE.COM' });
  assert.deepEqual(first, second);
  assert.equal(w.people.size, 1);
  assert.equal(w.sent.length, 1);
});

test('the daily cap stops the emails, not the sign-ups', async () => {
  const w = world();
  for (const name of ['a', 'b', 'c']) await w.form({ email: `${name}@example.com` });
  assert.equal(w.people.size, 3);
  assert.equal(w.sent.length, 2);
});

test('a welcome email that fails loses nobody, and no address reaches the log', async () => {
  const w = world({}, true);
  const answer = await w.form({ email: 'person@example.com' });
  assert.equal(answer.headers.location, '/subscribed/');
  assert.equal(w.people.size, 1);
  assert.ok(w.logged.some((line) => line.includes('welcome_failed')));
  assert.ok(!w.logged.join().includes('person@'));
});

test('robots, other sites, wrong types, bad addresses and a missing site address add nobody', async () => {
  const w = world();
  assert.equal(
    (await w.form({ email: 'a@example.com', website: 'x' })).headers.location,
    '/subscribed/',
  );
  for (const answer of [
    await w.form({ email: 'a@example.com' }, { 'sec-fetch-site': 'cross-site' }),
    await w.form({ email: 'a@example.com' }, { 'content-type': 'text/plain' }),
    await w.form({ email: 'nonsense' }),
    await w.form({}),
    await w.form({ email: 'a@example.com', more: 'x'.repeat(3000) }),
    await world({ siteAddress: null }).form({ email: 'a@example.com' }),
  ])
    assert.equal(answer.headers.location, '/signup-problem/');
  assert.equal(w.people.size, 0);
  assert.equal(w.sent.length, 0);
});

test('what counts as an address', () => {
  for (const good of ['a@b.co', 'first.last+tag@sub.example.com', "o'neil@example.org"])
    assert.equal(cleanAddress(good), good);
  for (const bad of [
    'a@b',
    '@example.com',
    'a..b@example.com',
    '.a@example.com',
    'a b@example.com',
    'a@example.com\nBcc: x@example.com',
    'a@-example.com',
    'a@example.123',
    `${'x'.repeat(65)}@example.com`,
    'नाम@example.com',
    undefined,
    7,
  ])
    assert.equal(cleanAddress(bad), null, String(bad));
});

test('opening the link in the email deletes nothing; the button does', async () => {
  const w = world();
  await w.form({ email: 'person@example.com' });
  const link = linkIn(w.sent[0]);
  assert.ok(link.startsWith(`${SITE}/api/v1/unsubscribe/?`));

  const page = await w.ask('GET', link);
  assert.equal(page.status, 200);
  assert.equal(w.people.size, 1);
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  // The page's own styles are allowed by hash, so the hash has to be right.
  const style = /<style>([\s\S]*?)<\/style>/.exec(page.body)![1];
  const hash = createHash('sha256').update(style).digest('base64');
  assert.ok(page.headers['content-security-policy'].includes(`'sha256-${hash}'`));

  const pressed = await w.ask('POST', link);
  assert.equal(pressed.headers.location, '/unsubscribed/');
  assert.equal(w.people.size, 0);
  assert.equal((await w.ask('POST', link)).headers.location, '/unsubscribed/', 'twice is fine');
});

test('a mail program can unsubscribe by itself, and a wrong key deletes nobody', async () => {
  const w = world();
  await w.form({ email: 'person@example.com' });
  const link = linkIn(w.sent[0]);
  await w.ask('POST', link.replace(/t=.*/, `t=${'x'.repeat(32)}`));
  assert.equal(w.people.size, 1);
  assert.equal((await w.ask('POST', link.replace(/&t=.*/, ''))).status, 400);

  const answer = await w.ask('POST', link, 'List-Unsubscribe=One-Click');
  assert.equal(answer.status, 200);
  assert.equal(w.people.size, 0);
});

test('a browser that says yes is kept, one that takes it back is removed', async () => {
  const w = world();
  const keys = {
    p256dh: generateVapidKeys().publicKey,
    auth: Buffer.alloc(16, 1).toString('base64url'),
  };
  const send = (path: string, data: unknown) =>
    w.ask('POST', path, JSON.stringify(data), 'application/json');

  assert.equal(
    (await send('/api/v1/push/subscribe', { endpoint: PUSH_ENDPOINT, keys })).status,
    200,
  );
  assert.equal(w.browsers.size, 1);
  for (const bad of [
    { endpoint: 'https://somebody.example/x', keys },
    { endpoint: PUSH_ENDPOINT, keys: { ...keys, auth: 'short' } },
    { endpoint: PUSH_ENDPOINT },
    {
      endpoint: PUSH_ENDPOINT,
      keys: { ...keys, p256dh: Buffer.alloc(65, 4).toString('base64url') },
    },
    [],
  ])
    assert.equal((await send('/api/v1/push/subscribe', bad)).status, 400);
  assert.equal((await send('/api/v1/push/unsubscribe', { endpoint: PUSH_ENDPOINT })).status, 200);
  assert.equal(w.browsers.size, 0);

  const off = world({ pushEnabled: false });
  assert.equal((await off.ask('POST', '/api/v1/push/subscribe')).status, 404);
});

test('only real push services are ever called', () => {
  assert.ok(isPushEndpoint(PUSH_ENDPOINT));
  assert.ok(isPushEndpoint('https://web.push.apple.com/abc'));
  for (const bad of [
    'http://fcm.googleapis.com/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://fcm.googleapis.com:8443/x',
    'https://user@fcm.googleapis.com/x',
    'https://169.254.169.254/',
  ])
    assert.ok(!isPushEndpoint(bad), bad);
});

test('the welcome email: both forms, the way out, the plain words, nothing that tracks', () => {
  const { settings } = world().deps;
  const link = `${SITE}/api/v1/unsubscribe/?id=1&t=2`;
  const mail = welcomeEmail({
    site: SITE,
    link,
    settings: { ...settings, authorName: '<b>A</b>' },
  });
  assert.ok(mail.text.includes(link));
  assert.ok(mail.html.includes(link.replace('&', '&amp;')));
  assert.equal(mail.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.ok(!mail.html.includes('<b>A</b>'), 'values are escaped');
  assert.ok(!/<img|<script|http:\/\//.test(mail.html));
  assert.ok(!/[–—!]/.test(mail.text), 'no dashes and no exclamation marks');
  assert.ok(Buffer.byteLength(mail.html) < 100_000, 'mail programs cut longer ones');
});

test('API Gateway sends a form as base64, and it is read back', () => {
  const request = toRequest({
    rawPath: '/api/v1/subscribe/',
    rawQueryString: 'a=1',
    headers: {},
    body: Buffer.from('email=a%40b.co').toString('base64'),
    isBase64Encoded: true,
    requestContext: { http: { method: 'POST' } },
  });
  assert.equal(request.body, 'email=a%40b.co');
  assert.equal(request.query.get('a'), '1');
});

test('what the table and the mail service are asked', async () => {
  const asked: any[] = [];
  let failure: Error | undefined;
  const client: any = {
    async send(command: any) {
      asked.push(command.input);
      if (failure) throw failure;
      return {};
    },
  };
  const store = makeStore(client, 'newsletter');
  const person = { id: 'i', email: 'a@b.co', token: 't', createdAt: 'now' };
  assert.equal(await store.addSubscriber(person), true);
  assert.equal(asked[0].Item.pk.S, 'sub#i');
  assert.equal(asked[0].ConditionExpression, 'attribute_not_exists(pk)');

  await store.count('welcome', '2026-12-29', 100);
  assert.equal(asked[1].Key.pk.S, 'count#welcome#2026-12-29');
  assert.equal(asked[1].ExpressionAttributeValues[':gone'].N, String(Date.UTC(2027, 0, 1) / 1000));

  failure = Object.assign(new Error('no'), { name: 'ConditionalCheckFailedException' });
  assert.equal(await store.addSubscriber(person), false);
  assert.equal(await store.removeSubscriber('i', 'wrong'), false);
  failure = new Error('something else');
  await assert.rejects(() => store.addSubscriber(person), /something else/);

  failure = undefined;
  asked.length = 0;
  const mail = makeMail(client, { from: 'A <no-reply@x.co>', replyTo: 'contact@x.co' });
  await mail.send({ to: 'a@b.co', subject: 's', text: 't', html: 'h', headers: { X: 'y' } });
  assert.deepEqual(asked[0].ReplyToAddresses, ['contact@x.co']);
  assert.deepEqual(asked[0].Content.Simple.Headers, [{ Name: 'X', Value: 'y' }]);
});

test('a notification goes to every browser, and the ones that are gone are removed', async () => {
  const receiver = generateVapidKeys();
  const auth = Buffer.alloc(16, 1).toString('base64url');
  const list = ['ok', 'gone', 'broken'].map((id) => ({
    id,
    endpoint: `${PUSH_ENDPOINT}-${id}`,
    p256dh: receiver.publicKey,
    auth,
  }));
  const removed: string[] = [];
  const called: string[] = [];
  const deps = {
    store: {
      async *pushSubscriptions() {
        yield* list;
      },
      async removePush(id: string) {
        removed.push(id);
      },
    },
    vapid: { subject: 'mailto:contact@site.example', ...generateVapidKeys() },
    fetch: async (url: string) => {
      called.push(url);
      return { status: url.endsWith('ok') ? 201 : url.endsWith('gone') ? 410 : 500 };
    },
  };
  const message = checkMessage({ title: 'New video', path: '/videos/' });
  assert.deepEqual(await sendToAll(message, { ...deps, dryRun: true }), {
    browsers: 3,
    sent: 0,
    gone: 0,
    failed: 0,
  });
  assert.equal(called.length, 0);
  assert.deepEqual(await sendToAll(message, deps), { browsers: 3, sent: 1, gone: 1, failed: 1 });
  assert.deepEqual(removed, ['gone']);
  assert.throws(() => checkMessage({ title: '' }));
  assert.throws(() => checkMessage({ title: 'x', path: '//evil.example' }));
});

// ---- the stack -----------------------------------------------------------------------------

const on = (pushPublicKey: string | null = null) =>
  build({ newsletter: { ...realConfig.newsletter, siteAddress: SITE, pushPublicKey } });

test('nothing of the newsletter exists until the site has an address', () => {
  assert.equal(realConfig.newsletter.siteAddress, null);
  assert.equal(build().backend, undefined);
});

test('the table is called newsletter, holds one kind of key, and is kept for good', () => {
  const { app, backend } = on();
  assert.doesNotThrow(() => app.synth(), 'the security checks pass');
  assert.equal(backend!.terminationProtection, true);
  const table = onlyResource(Template.fromStack(backend!), 'AWS::DynamoDB::Table');
  assert.equal(table.Properties.TableName, 'newsletter');
  assert.equal(table.Properties.BillingMode, 'PAY_PER_REQUEST');
  assert.equal(table.Properties.DeletionProtectionEnabled, true);
  assert.equal(table.Properties.PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled, true);
  assert.equal(table.DeletionPolicy, 'Retain');
  assert.equal(table.UpdateReplacePolicy, 'Retain');
});

test('the public function can add and delete, cannot read, and can send only as no-reply', () => {
  const template = Template.fromStack(on().backend!);
  const all = resourcesOfType(template, 'AWS::IAM::Policy')
    .filter((p) => JSON.stringify(p.Properties.Roles).includes('newsletterapi'))
    .flatMap((p) => statements(p.Properties.PolicyDocument));
  assert.equal(all.length, 3);
  const actions = all.flatMap((s) => s.Action);
  assert.ok(!actions.some((a: string) => /Get|Query|Scan|\*/.test(a)), actions.join());
  const send = all.find((s) => s.Action === 'ses:SendEmail');
  assert.deepEqual(send.Condition, {
    StringEquals: { 'ses:FromAddress': 'no-reply@imswarnil.com' },
  });
  for (const role of resourcesOfType(template, 'AWS::IAM::Role'))
    assert.equal(
      role.Properties.PermissionsBoundary,
      `arn:aws:iam::${identity.accountId}:policy/imswarnil-limit`,
    );
  const stage = onlyResource(template, 'AWS::ApiGatewayV2::Stage');
  assert.equal(stage.Properties.DefaultRouteSettings.ThrottlingRateLimit, 10);
});

test('the site sends /api/ to the API, uncached, and only when there is one', () => {
  const distribution = (site: ReturnType<typeof build>['site']) =>
    onlyResource(Template.fromStack(site), 'AWS::CloudFront::Distribution').Properties
      .DistributionConfig;
  assert.equal(distribution(build().site).CacheBehaviors, undefined);
  const [api] = distribution(on().site).CacheBehaviors;
  assert.equal(api.PathPattern, '/api/*');
  assert.equal(api.ViewerProtocolPolicy, 'https-only');
  assert.equal(api.FunctionAssociations, undefined);
});

test('push adds one function, the only one that reads the list and the key', () => {
  const { app, backend } = on(generateVapidKeys().publicKey);
  assert.doesNotThrow(() => app.synth());
  const template = Template.fromStack(backend!);
  assert.equal(resourcesOfType(template, 'AWS::Lambda::Function').length, 3);
  assert.equal(
    resourcesOfType(Template.fromStack(on().backend!), 'AWS::Lambda::Function').length,
    2,
  );
  const text = JSON.stringify(template.toJSON());
  assert.ok(text.includes('/imswarnil/prod/newsletter/push-private-key'));
});
