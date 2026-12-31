/** The old site's addresses, and the two Workers that know where they went. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { moved } from '../../../edge/redirects.js';
import worker from '../../../edge/worker.js';
import www from '../../../edge/www.js';
import site from '../site.json' with { type: 'json' };

const where = { home: 'https://imswarnil.com', login: 'https://imswarnil.com/login' };
const BLOG = 'https://blog.imswarnil.com';
const go = (path: string) => moved(new URL(path, where.home), where)?.to ?? null;

/** Every address in the old site's sitemap on 2026-12-30, and where it has to end. null: it stays. */
const OLD: Record<string, string | null> = {
  '/': null,
  '/about/': null,
  '/ads-txt/': 'https://imswarnil.com/ads.txt',
  '/answers/': `${BLOG}/`,
  '/answers/which-salesforce-certification-should-i-take-first/': `${BLOG}/answers/which-salesforce-certification-should-i-take-first/`,
  '/archive/': `${BLOG}/`,
  '/as/swarnil/': `${BLOG}/as/swarnil/`,
  '/blog/': `${BLOG}/`,
  '/blog/blogging-is-dead-because-of-ai-but/': `${BLOG}/blog/blogging-is-dead-because-of-ai-but/`,
  '/blog/the-real-cost-of-moving-to-budapest/': `${BLOG}/blog/the-real-cost-of-moving-to-budapest/`,
  '/bangalore-job-hunt/': 'https://imswarnil.com/videos/',
  '/can-i-get-job-in-bangalore/':
    'https://blog.imswarnil.com/blog/best-city-for-freshers-to-get-a-job/',
  '/going-bangalore-for-job/': 'https://imswarnil.com/videos/',
  '/how-is-the-life-of-job-seeker-in-bangalore/': `${BLOG}/blog/best-city-for-freshers-to-get-a-job/`,
  '/i-want-to-become-youtuber/': `${BLOG}/blog/why-i-want-to-become-a-youtuber/`,
  '/membership/': `${BLOG}/membership/`,
  '/contact/': null,
  '/courses/': null,
  '/courses/ghost-themes-without-forking/': `${BLOG}/courses/ghost-themes-without-forking/`,
  '/courses/ghost-themes/importing-a-release/': `${BLOG}/courses/ghost-themes/importing-a-release/`,
  '/courses/ghost-themes/the-ledger/': `${BLOG}/courses/ghost-themes/the-ledger/`,
  '/courses/ghost-themes/two-branches-no-fork/': `${BLOG}/courses/ghost-themes/two-branches-no-fork/`,
  '/lessons/': `${BLOG}/`,
  '/newsletters/': `${BLOG}/`,
  '/newsletters/forty-components-and-one-hover/': `${BLOG}/newsletters/forty-components-and-one-hover/`,
  '/now/': `${BLOG}/now/`,
  '/privacy/': null,
  '/projects/': null,
  '/projects/swarnil-broadcast-kit/': `${BLOG}/projects/swarnil-broadcast-kit/`,
  '/projects/swarnil-design-system/': `${BLOG}/projects/swarnil-design-system/`,
  '/resume/': null,
  '/rss/': `${BLOG}/rss/`,
  '/signin/': `${where.login}/`,
  '/login/': null,
  '/signup/': `${where.login}/signup/`,
  '/sitemap/': `${BLOG}/`,
  '/tag/channel/': `${BLOG}/tag/channel/`,
  '/tag/design-system/': `${BLOG}/tag/design-system/`,
  '/tag/ghost-themes/': `${BLOG}/tag/ghost-themes/`,
  '/tag/italy/': `${BLOG}/tag/italy/`,
  '/tag/letters/': `${BLOG}/tag/letters/`,
  '/tag/life/': `${BLOG}/tag/life/`,
  '/tag/obs-studio-plugin/': `${BLOG}/tag/obs-studio-plugin/`,
  '/tag/salesforce/': `${BLOG}/tag/salesforce/`,
  '/tag/writing/': `${BLOG}/tag/writing/`,
  '/travel/': `${BLOG}/`,
  '/travel/amalfi-coast-slowly/': `${BLOG}/travel/amalfi-coast-slowly/`,
  '/watch/': 'https://imswarnil.com/videos/',
  '/watch/shorts/': 'https://imswarnil.com/videos/',
  '/watch/shorts/sample-short/': `${BLOG}/watch/shorts/sample-short/`,
  '/watch/videos/': 'https://imswarnil.com/videos/',
  '/watch/videos/sample-video/': `${BLOG}/watch/videos/sample-video/`,
  // and what was never in a sitemap
  '/privacy-policy/': 'https://imswarnil.com/privacy/',
  '/privacy-policy': 'https://imswarnil.com/privacy/',
  '/terms-and-condition': 'https://imswarnil.com/terms/',
  '/feed/': `${BLOG}/rss/`,
  '/archive/rss/': `${BLOG}/rss/`,
  '/blog/rss/': `${BLOG}/rss/`,
  '/content/images/2026/01/a.jpg': `${BLOG}/content/images/2026/01/a.jpg`,
  '/members/?token=x&action=signin': `${BLOG}/members/?token=x&action=signin`,
  '/unsubscribe/?uuid=x': `${BLOG}/unsubscribe/?uuid=x`,
  '/ghost/#/posts': `${BLOG}/ghost/`,
};

test('every old address goes where its page is now, in one step', () => {
  for (const [path, to] of Object.entries(OLD)) {
    assert.equal(go(path), to, path);
    if (to?.startsWith(`${where.home}/`)) assert.equal(moved(new URL(to), where), null, to);
  }
});

test('no page of this site is ever sent away', () => {
  const own = [...site.pages.map(({ path }) => path), ...site.sections.map((s) => `/${s.slug}/`)];
  for (const path of [...own, '/subscribed/', '/ads.txt', '/nav/v1.js', '/robots.txt'])
    assert.equal(go(path), null, path);
});

test('nobody is sent to an address that a stranger chose', () => {
  for (const path of ['//evil.example/', '/blog//evil.example/', '/tag/https://evil.example/'])
    assert.ok(!(go(path) ?? '').includes('//evil'), path);
  const next = (value: string) =>
    new URL(go(`/signin/?next=${encodeURIComponent(value)}`)!).searchParams.get('next');
  assert.equal(next('/guestbook/'), 'https://imswarnil.com/guestbook/');
  for (const value of ['//evil.example/', '/\\evil.example/', 'https://evil.example/', 'x'])
    assert.equal(next(value), null, value);
  // Without a login here, the blog's own.
  const without = (path: string) => moved(new URL(path, where.home), { home: where.home });
  assert.deepEqual(without('/login/?next=//evil.example/'), {
    to: `${BLOG}/sign-in/`,
    status: 302,
  });
  assert.equal(without('/signup/')?.to, `${BLOG}/sign-up/`);
  assert.equal(without('/reset/'), null);
});

test('www goes to the name without it, and an old address straight to its new one', () => {
  const env = { HOME: where.home };
  const ask = (path: string) => {
    const answer = www.fetch(new Request(`https://www.imswarnil.com${path}`), env);
    return [answer.status, answer.headers.get('location')];
  };
  assert.deepEqual(ask('/contact/?a=1'), [301, 'https://imswarnil.com/contact/?a=1']);
  assert.deepEqual(ask('/privacy-policy/'), [301, 'https://imswarnil.com/privacy/']);
  assert.deepEqual(ask('/travel/x/'), [301, `${BLOG}/travel/x/`]);
  // Empty for now, and pages of this site later: nobody's browser may remember the blog.
  for (const page of ['/travel/', '/answers/']) assert.deepEqual(ask(page), [302, `${BLOG}/`]);
  assert.deepEqual(ask('/login/'), [301, 'https://imswarnil.com/login/']);
  assert.deepEqual(ask('//evil.example/'), [301, 'https://imswarnil.com//evil.example/']);
});

/** The wrangler files are JSON with comments. */
const config = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../edge/${name}`, import.meta.url), 'utf8')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/,(\s*[}\]])/g, '$1'),
  );

test('Cloudflare hands the Worker every old address, and staging and live differ in names only', () => {
  const [staging, live] = [config('wrangler.jsonc'), config('wrangler.live.jsonc')];
  assert.deepEqual(staging.assets, live.assets);
  const fits = (path: string) =>
    live.assets.run_worker_first.some((pattern: string) =>
      new RegExp(`^${pattern.replaceAll('*', '.*')}$`).test(path),
    );
  for (const [path, to] of Object.entries(OLD))
    if (to) assert.ok(fits(new URL(path, where.home).pathname), path);
  for (const path of ['/about/', '/_astro/x.js', '/resume/']) assert.ok(!fits(path), path);
  assert.ok(fits('/'), 'the first page shows what is new');
  assert.ok(!JSON.stringify(staging).includes('"https://imswarnil.com"'));
  assert.ok(!JSON.stringify([live, config('wrangler.www.jsonc')]).includes('staging'));
});

test('the Worker sends the API on, sends old addresses away, and leaves the rest to the files', async () => {
  const real = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (request: Request) => {
    seen.push(request.url);
    return new Response('{}');
  }) as typeof fetch;
  const env = {
    API_HOST: 'api.example',
    COMMUNITY: 'on',
    HOME: where.home,
    LOGIN_ADDRESS: where.login,
    ASSETS: { fetch: async () => new Response('file') },
  };
  const ask = (path: string, more = {}) =>
    worker.fetch(new Request(where.home + path), { ...env, ...more });
  try {
    // Without comments their address is closed, and nothing is asked of the API.
    const closed = await ask('/api/v1/community/comments/', { COMMUNITY: undefined });
    assert.deepEqual([closed.status, seen.length], [404, 0]);
    await ask('/api/v1/community/comments/?page=guestbook');
    assert.deepEqual(seen, ['https://api.example/api/v1/community/comments/?page=guestbook']);
    const old = await ask('/blog/x/');
    assert.deepEqual([old.status, old.headers.get('location')], [301, `${BLOG}/blog/x/`]);
    assert.equal(await (await ask('/projects/')).text(), 'file');
  } finally {
    globalThis.fetch = real;
  }
});
