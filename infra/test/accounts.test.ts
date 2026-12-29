import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeUsers } from '../functions/accounts/cognito.mjs';
import { AccountError, handle, type Deps, type User } from '../functions/accounts/core.mjs';
import { build, configWith, resourcesOfType, statements } from './helpers';
import { Template } from 'aws-cdk-lib/assertions';

const ID = 'a'.repeat(64);

function world(user: Partial<User> | null) {
  const removed: string[] = [];
  const calls: string[] = [];
  const done = (name: string) => async () => void calls.push(name);
  const deps: Deps = {
    users: {
      signUp: done('signUp'),
      confirm: done('confirm'),
      resend: done('resend'),
      logIn: async (_email, password) => {
        if (password === 'needs a code') return { session: 's' };
        if (password !== 'right password') throw new AccountError('wrong');
        return { access: 'A', refresh: 'R' };
      },
      logInCode: async () => ({ access: 'A', refresh: 'R' }),
      renew: async (refresh) => (refresh === 'R' ? { access: 'A' } : null),
      check: async (access) =>
        access === 'A' && user
          ? { email: 'a@example.com', groups: [], secondStep: false, ...user }
          : null,
      logOut: done('logOut'),
      forgot: done('forgot'),
      reset: done('reset'),
      startSecondStep: async () => 'KEY',
      finishSecondStep: done('finishSecondStep'),
    },
    people: {
      list: async () => ({
        people: [{ id: ID, email: 'reader@example.com', createdAt: 'x', welcomed: true }],
      }),
      remove: async (id) => void removed.push(id),
    },
    settings: { secureCookies: true },
    log: () => {},
  };
  const ask = async (
    method: string,
    path: string,
    { data, cookie, site }: { data?: unknown; cookie?: string; site?: string } = {},
  ) => {
    const answer = await handle(
      {
        method,
        path: `/api/v1/${path}`,
        query: new URLSearchParams(),
        headers: { 'content-type': 'application/json', cookie, 'sec-fetch-site': site },
        body: data === undefined ? '' : JSON.stringify(data),
      },
      deps,
    );
    return { ...answer, data: JSON.parse(answer.body) };
  };
  return { deps, ask, removed, calls };
}
const SESSION = '__Host-access=A';

test('logging in sets two cookies no script can read, and shows no token', async () => {
  const { ask } = world({});
  const answer = await ask('POST', 'auth/login', {
    data: { email: 'a@example.com', password: 'right password' },
  });
  assert.equal(answer.data.ok, true);
  assert.equal(answer.cookies.length, 2);
  for (const cookie of answer.cookies) {
    assert.match(cookie, /^__Host-/);
    assert.match(cookie, /; Path=\/; .*HttpOnly; SameSite=Lax; Secure$/);
  }
  assert.equal(answer.body, '{"ok":true}');
});

test('a wrong password, a page elsewhere and a plain form set nothing', async () => {
  const { ask, deps } = world({});
  const data = { email: 'a@example.com', password: 'right password' };
  const wrong = await ask('POST', 'auth/login', { data: { ...data, password: 'x' } });
  assert.deepEqual([wrong.status, wrong.data.error, wrong.cookies.length], [400, 'wrong', 0]);
  for (const site of ['cross-site', 'same-site'])
    assert.equal((await ask('POST', 'auth/login', { data, site })).cookies.length, 0);
  const form = await handle(
    {
      method: 'POST',
      path: '/api/v1/auth/login',
      query: new URLSearchParams(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'email=a@example.com&password=right password',
    },
    deps,
  );
  assert.equal(form.status, 400);
});

test('with a second step on, a password alone gives no session', async () => {
  const { ask } = world({});
  const answer = await ask('POST', 'auth/login', {
    data: { email: 'a@example.com', password: 'needs a code' },
  });
  assert.equal(answer.data.next, 'code');
  assert.equal(answer.cookies.length, 0);
});

test('an old session is renewed, and logging out ends it', async () => {
  const { ask, calls } = world({});
  const me = await ask('GET', 'auth/me', { cookie: '__Host-access=old; __Host-refresh=R' });
  assert.equal(me.data.email, 'a@example.com');
  assert.equal(me.cookies.length, 1);
  assert.equal((await ask('GET', 'auth/me')).data.ok, false);
  const out = await ask('POST', 'auth/logout', { data: {}, cookie: '__Host-refresh=R' });
  assert.ok(out.cookies.every((c) => c.includes('Max-Age=0')));
  assert.deepEqual(calls, ['logOut']);
});

test('the admin routes refuse everybody but an admin with a second step', async () => {
  const refused: [string, Partial<User> | null, string | undefined][] = [
    ['nobody', null, undefined],
    ['a made-up session', null, '__Host-access=forged'],
    ['a reader', { secondStep: true }, SESSION],
    ['another group', { groups: ['admins', 'Admin'], secondStep: true }, SESSION],
    ['an admin without a second step', { groups: ['admin'] }, SESSION],
  ];
  for (const [who, user, cookie] of refused) {
    const w = world(user);
    for (const answer of [
      await w.ask('GET', 'admin/people', { cookie }),
      await w.ask('POST', 'admin/people/remove', { cookie, data: { id: ID } }),
    ]) {
      assert.equal(answer.status, 401, who);
      assert.ok(!answer.body.includes('reader@'), who);
    }
    assert.deepEqual(w.removed, [], who);
  }

  const w = world({ groups: ['admin'], secondStep: true });
  assert.equal((await w.ask('GET', 'admin/people', { cookie: SESSION })).data.people.length, 1);
  await w.ask('POST', 'admin/people/remove', {
    cookie: SESSION,
    data: { id: ID },
    site: 'cross-site',
  });
  assert.deepEqual(w.removed, [], 'a page elsewhere cannot use the admin’s session');
  await w.ask('POST', 'admin/people/remove', { cookie: SESSION, data: { id: ID } });
  assert.deepEqual(w.removed, [ID]);
});

test('a token from another pool or client is refused before Cognito is asked', async () => {
  const token = (claims: object) =>
    `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`;
  let asked = 0;
  const client: any = {
    async send() {
      asked += 1;
      return { UserAttributes: [{ Name: 'email', Value: 'a@b.co' }] };
    },
  };
  const users = makeUsers(client, { clientId: 'c', issuer: 'https://pool' });
  const good = { iss: 'https://pool', client_id: 'c', token_use: 'access' };
  for (const bad of [
    { ...good, iss: 'https://other', 'cognito:groups': ['admin'] },
    { ...good, client_id: 'other' },
    { ...good, token_use: 'id' },
  ])
    assert.equal(await users.check(token(bad)), null);
  assert.equal(await users.check('nonsense'), null);
  assert.equal(asked, 0);
  assert.equal((await users.check(token(good)))?.email, 'a@b.co');
});

test('signing up with an address that has an account says the same as a new one', async () => {
  const client: any = {
    async send() {
      throw Object.assign(new Error('taken'), { name: 'UsernameExistsException' });
    },
  };
  await makeUsers(client, { clientId: 'c', issuer: 'i' }).signUp('a@b.co', 'x');
});

test('staging is a second copy: its own bucket, people and accounts, never indexed', () => {
  const { staging, app } = build({
    staging: { ...configWith().staging!, siteAddress: 'https://staging.example' },
  });
  assert.doesNotThrow(() => app.synth(), 'the security checks pass');
  const site = JSON.stringify(Template.fromStack(staging!.site).toJSON());
  assert.ok(site.includes('imswarnil-com-staging') && site.includes('noindex'));
  const template = Template.fromStack(staging!.backend!);
  const [table] = resourcesOfType(template, 'AWS::DynamoDB::Table');
  assert.equal(table.Properties.TableName, 'newsletter-staging');
  const [pool] = resourcesOfType(template, 'AWS::Cognito::UserPool');
  assert.equal(pool.Properties.DeletionProtection, 'ACTIVE');
  const accounts = resourcesOfType(template, 'AWS::IAM::Policy').filter((p) =>
    /"accountsrole/i.test(JSON.stringify(p.Properties.Roles)),
  );
  const actions = accounts.flatMap((p) =>
    statements(p.Properties.PolicyDocument).flatMap((s) => s.Action),
  );
  assert.deepEqual(actions, ['logs:CreateLogStream', 'logs:PutLogEvents']);
});
