/** What the browser does with the community API's answers, against the real rules. */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { BASE, handle, LENGTHS } from '../../../infra/functions/community/core.mjs';
import { type Comment, community, WORDS } from '../src/scripts/community/client.ts';
import { dayOf, threads } from '../src/scripts/community/thread.ts';

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});
const answers = (body: string, status = 200) => {
  globalThis.fetch = async () => new Response(body, { status });
};
const comment = (id: string, at: string, parent: string | null = null): Comment => ({
  id,
  anchor: `comment-${id}`,
  at,
  name: 'A',
  text: id,
  parent,
});

test('newest first, with the answers under each in the order they were given', () => {
  const found = threads([
    comment('new', '2026-12-03'),
    comment('second', '2026-12-05', 'old'),
    comment('first', '2026-12-04', 'old'),
    comment('old', '2026-12-01'),
  ]);
  assert.deepEqual(
    found.map((t) => [t.comment.id, t.answers.map(({ id }) => id)]),
    [
      ['new', []],
      ['old', ['first', 'second']],
    ],
  );
});

test('an answer to a comment that is gone stands by itself, and nothing is shown twice', () => {
  const lost = comment('lost', '2026-12-02', 'gone');
  assert.deepEqual(
    threads([lost, lost]).map((t) => t.comment.id),
    ['lost'],
  );
});

test('the day, with the year only when it is another one', () => {
  const now = new Date('2026-12-29T12:00:00Z');
  assert.equal(dayOf('2026-11-13T12:00:00Z', now), '13 Nov');
  assert.equal(dayOf('2025-11-13T12:00:00Z', now), '13 Nov 2025');
  assert.equal(dayOf('nonsense', now), '');
});

test('no API, a web page in its place, or a code nobody knows: never taken for an answer', async () => {
  const api = community(`${BASE}/`);
  answers('<!doctype html>', 404);
  assert.deepEqual(await api.reactions('home'), { ok: false, error: 'away' });
  assert.equal(await api.me('home'), 'away');
  answers('{"ok":false}');
  assert.equal(await api.me('home'), null);
  answers('{"ok":false,"error":"toString"}', 400);
  assert.deepEqual(await api.reactions('home'), { ok: false, error: 'failed' });
  globalThis.fetch = async () => {
    throw new TypeError('offline');
  };
  assert.deepEqual(await api.send('contact', {}), { ok: false, error: 'away' });
});

test("every call is one the API's own rules understand", async () => {
  const kept: Record<string, unknown>[] = [];
  const store = {
    count: async () => true,
    shown: async () => ({ comments: [] }),
    own: async () => [],
    person: async () => ({ name: 'Asha', mailsOff: false }),
    addComment: async (item: Record<string, unknown>) => Boolean(kept.push(item)),
    removeComment: async () => true,
    reactions: async () => ({ like: 1, dislike: 0, yours: 'like' }),
    swapReaction: async () => true,
    addFeedback: async (item: Record<string, unknown>) => void kept.push(item),
    addContact: async (item: Record<string, unknown>) => void kept.push(item),
    active: async () => true,
  };
  const deps = {
    store,
    mail: { send: async () => {} },
    session: { whoIs: async () => ({ who: { id: 'x', email: 'a@example.com' }, cookies: [] }) },
    settings: {
      siteName: 's',
      siteAddress: 'https://example.com',
      contactAddress: 'c@example.com',
      authorName: 'S',
      consoleAddress: 'https://admin.example.com',
    },
    now: () => new Date('2026-12-29T12:00:00Z'),
    log: () => {},
  };
  globalThis.fetch = async (address, init) => {
    const url = new URL(String(address), 'https://example.com');
    const answer = await handle(
      {
        method: init?.method ?? 'GET',
        path: url.pathname,
        query: url.searchParams,
        headers: {
          ...(init?.headers as Record<string, string>),
          origin: 'https://example.com',
        },
        body: String(init?.body ?? ''),
      },
      deps as unknown as Parameters<typeof handle>[1],
    );
    return new Response(answer.body, { status: answer.status });
  };
  const api = community(`${BASE}/`);
  const list = await api.comments('guestbook');
  assert.ok(list.ok && list.next === null);
  const me = await api.me('guestbook');
  assert.ok(me && me !== 'away' && me.name === 'Asha');
  const sent = await api.comment({ page: 'guestbook', name: 'Asha', text: 'Hello' });
  assert.ok(sent.ok && sent.comment.state === 'waiting' && sent.comment.anchor);
  assert.ok((await api.remove('guestbook', sent.ok ? sent.comment.id : '')).ok);
  const liked = await api.react('feedback', 'like');
  assert.ok(liked.ok && liked.like === 1 && liked.yours === 'like');
  assert.ok((await api.send('feedback', { kind: 'suggestion', text: 'x', page: 'feedback' })).ok);
  assert.ok((await api.send('contact', { name: 'A', email: 'a@example.com', text: 'x' })).ok);
  assert.equal(kept.length, 3);
  assert.deepEqual(await api.send('contact', { name: '@', email: 'a@example.com', text: 'x' }), {
    ok: false,
    error: 'name',
  });
  assert.ok(Object.hasOwn(WORDS, 'name'));
  assert.deepEqual(LENGTHS, { name: 40, comment: 2000, feedback: 2000, contact: 4000 });
});

test('what needs a person goes to the login with their session, and nothing else does', async () => {
  const asked: [string, string | undefined][] = [];
  globalThis.fetch = async (address, init) => {
    asked.push([String(address), init?.credentials]);
    return new Response('{"ok":true}');
  };
  const api = community(`${BASE}/`, 'https://login.example/login');
  await api.me('guestbook');
  await api.comment({ text: 'x' });
  await api.remove('guestbook', 'x');
  await api.comments('guestbook');
  await api.reactions('guestbook');
  await api.send('contact', {});
  const login = `https://login.example${BASE}`;
  assert.deepEqual(asked, [
    [`${login}/mine/?page=guestbook`, 'include'],
    [`${login}/comments/`, 'include'],
    [`${login}/comments/delete/`, 'include'],
    [`${BASE}/comments/?page=guestbook&order=new`, undefined],
    [`${BASE}/reactions/?page=guestbook`, undefined],
    [`${BASE}/contact/`, undefined],
  ]);
});
