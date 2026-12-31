/** Courses, lessons and projects: written in the console, put into the built page by the Worker. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../../../edge/worker.js';
import { written } from '../../../edge/works.js';

const HOME = 'https://imswarnil.com';
const SHELL = `<!DOCTYPE html><html><head><title>A</title><meta name="description" content="b"><link rel="canonical" href="${HOME}/shell/"><meta name="robots" content="noindex, nofollow"><meta property="og:title" content="A"><meta property="og:description" content="b"><meta property="og:url" content="x"><meta property="og:image" content="i"></head><body class="site"><nav class="sw-nav" aria-label="Main"><a href="/courses/" data-bar-place="/courses/">Courses</a><a href="/projects/">Projects</a></nav><main class="sw-wrap" id="main"><h1>A</h1><script type="module" src="/_astro/x.js"></script></main></body></html>`;
const work = {
  title: 'One & <two>',
  slug: 'one',
  line: 'A line that costs $& nothing.',
  image: '',
  alt: '',
  tags: ['Web'],
  words: 'Hello',
  sample: false,
  updatedAt: '2026-12-31T00:00:00.000Z',
  level: 'beginner',
};
const lesson = { title: 'First', slug: 'first', kind: 'video', minutes: 75 };
const quiz = { ask: 'Which?', answers: ['a', 'b'], right: 1, why: 'Because.' };
const sections = [{ name: '', lessons: [lesson, { ...lesson, slug: 'second', title: 'Second' }] }];
const ANSWERS: Record<string, unknown> = {
  course: { works: [{ ...work, lessons: 2, minutes: 150 }] },
  'course/one': { work, draft: false, sections },
  'course/one/first': {
    work,
    draft: false,
    sections,
    lesson: {
      ...lesson,
      video: 'https://www.youtube.com/watch?v=abcdefghijk',
      words: '# Big\n\n<script>x</script>',
      files: [],
      questions: [quiz],
    },
  },
  'course/sample': { work: { ...work, slug: 'sample', sample: true }, draft: false, sections: [] },
  [`course/hidden?key=${'k'.repeat(24)}`]: { work, draft: true, sections },
  project: { works: [] },
};
const asked: string[] = [];
const env = {
  HOME,
  WORKS: {
    fetch: async (address: string) => {
      asked.push(address);
      const path = address.replace('https://library.imswarnil.com/works/', '');
      // A Worker that does not know the name the site asks by: 404, and no word.
      if (path.includes('unknown')) return new Response(null, { status: 404 });
      if (path.includes('broken')) return new Response('null', { status: 503 });
      return ANSWERS[path] ? Response.json(ANSWERS[path]) : new Response('null', { status: 404 });
    },
  },
  ASSETS: {
    fetch: async (request: Request) =>
      new URL(request.url).pathname === '/shell/'
        ? new Response(SHELL, { headers: { 'content-type': 'text/html', etag: 'x' } })
        : new Response('file', { status: request.url.includes('nothing') ? 404 : 200 }),
  },
};
const ask = (path: string, home = HOME) =>
  worker.fetch(new Request(home + path), { ...env, HOME: home });

test('a course is a page of its own, with its words and nothing else of its words', async () => {
  const answer = await ask('/courses/one/');
  const html = await answer.text();
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get('etag'), null);
  assert.match(html, /<title>One &#38; &#60;two&#62;: a course by/);
  assert.match(html, /costs \$&#38; nothing/);
  assert.match(html, /canonical" href="https:\/\/imswarnil\.com\/courses\/one\/"/);
  assert.match(html, /name="robots" content="index, follow/);
  assert.match(html, /data-bar-place="\/courses\/" aria-current="true"/);
  assert.match(html, /2 lessons.*2 h 30 min/);
  assert.equal(html.match(/<h1/g)?.length, 1);
  assert.match(html, /<script type="module" src="\/_astro\/x\.js"><\/script>/);
  const data = JSON.parse(/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!);
  assert.deepEqual(
    data['@graph'].map((one: Record<string, string>) => one['@type']),
    ['BreadcrumbList', 'Course'],
  );
});

test('a lesson has its video behind a press, its questions, and the one after it', async () => {
  const html = await (await ask('/courses/one/first/')).text();
  assert.match(html, /data-youtube="abcdefghijk"/);
  assert.ok(!html.includes('<iframe') && !html.includes('<script>x'));
  assert.match(html, /<h2>Big<\/h2>/);
  assert.match(html, /data-right="1"/);
  assert.match(html, /rel="next"><small>Lesson 2/);
  assert.ok(!html.includes('rel="prev"'));
});

test('samples, drafts and staging are never in search results', async () => {
  const robots = async (path: string, home?: string) =>
    /name="robots" content="(\w+)/.exec(await (await ask(path, home)).text())?.[1];
  assert.equal(await robots('/courses/sample/'), 'noindex');
  assert.equal(await robots('/courses/one/', 'https://staging.imswarnil.com'), 'noindex');
  const draft = await ask(`/courses/hidden/?key=${'k'.repeat(24)}`);
  assert.equal(draft.headers.get('cache-control'), 'no-store');
  assert.equal(draft.headers.get('referrer-policy'), 'no-referrer');
  const html = await draft.text();
  assert.match(html, /name="robots" content="noindex/);
  assert.ok(html.includes(`/first/?key=${'k'.repeat(24)}`));
});

test('nothing there: the old address, the page that says coming soon, or a short break', async () => {
  const old = await ask('/courses/ghost-themes/the-ledger/');
  assert.equal(
    old.headers.get('location'),
    'https://blog.imswarnil.com/courses/ghost-themes/the-ledger/',
  );
  assert.equal(await (await ask('/projects/')).text(), 'file');
  // Away is not gone: a browser would keep "moved for good".
  assert.equal((await ask('/courses/broken/')).status, 503);
  assert.equal((await ask('/courses/unknown/')).status, 503, 'not sent to the blog for good');
  assert.equal((await ask('/courses/one')).headers.get('location'), '/courses/one/');
  assert.equal((await ask('/shell/')).status, 404);
  assert.equal(
    await (
      await worker.fetch(new Request(`${HOME}/courses/`), { ...env, WORKS: undefined })
    ).text(),
    'file',
  );
});

test('the sitemap names what is published', async () => {
  const xml = await (await ask('/sitemap-works.xml')).text();
  assert.deepEqual(
    [...xml.matchAll(/<loc>([^<]+)/g)].map((m) => m[1]!.replace(HOME, '')),
    [
      '/courses/',
      '/courses/one/',
      '/courses/one/first/',
      '/courses/one/second/',
      '/videos/going-to-bangalore-for-a-job/',
      '/videos/bangalore-job-hunt-begins/',
    ],
  );
});

test('Markdown makes no HTML of its own and no strange address', () => {
  for (const bad of [
    '<img src=x onerror=alert(1)>',
    'a <b onclick="x">b</b>',
    '[x](javascript:alert(1))',
    '[x](data:text/html,x)',
    '![x](https://evil.example/a.png)',
    '![x](https://media.imswarnil.com.evil.example/a.png)',
    '![x](https://library.imswarnil.com.evil.example/a.png)',
    '[x](https://a.example/"onmouseover="x)',
  ])
    assert.doesNotMatch(written(bad), /<(?!(?:\/?p|\/a|a href="[^"]*")>)/, bad);
  assert.ok(!written('[x](javascript:alert(1))').includes('javascript'));
  for (const host of ['library', 'media'])
    assert.match(written(`![A cat](https://${host}.imswarnil.com/a/b.png)`), /alt="A cat"/);
});

// ---- the first page (edge/home.js)
const FEED = `<rss><channel><title>x</title>${[
  [
    'One &amp; two',
    'blog/one',
    '<media:content url="https://media.imswarnil.com/a/b.jpg" medium="image"/>',
  ],
  ['<![CDATA[Two <b>]]>', 'blog/two', '<media:content url="https://elsewhere.example/b.jpg"/>'],
  ['Why?', 'answers/why', ''],
  ['A course of the old kind', 'courses/old', ''],
]
  .map(
    ([title, path, more]) =>
      `<item><title>${title}</title><description>Line</description><link>https://blog.imswarnil.com/${path}/</link><category>Life</category><pubDate>Sun, 20 Sep 2026 09:00:00 GMT</pubDate><content:encoded><![CDATA[<link>https://bad.example/</link>]]></content:encoded>${more}</item>`,
  )
  .join('')}<item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>`;
const HOMEPAGE =
  '<main><!--live:writing--><p>before</p><!--/live--><!--live:courses--><!--/live--><!--live:answers--><!--/live--><!--live:projects--><b>rows</b><!--/live--></main>';
const homeEnv = { ...env, ASSETS: { fetch: async () => new Response(HOMEPAGE) } };

test('the first page shows what the blog and the console published, and escapes it', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(FEED));
  const html = await (await worker.fetch(new Request(`${HOME}/`), homeEnv)).text();
  assert.match(html, /One &#38; two/);
  assert.match(html, /Two &#60;b&#62;/);
  assert.match(html, /sw-qa-q">Why\?/);
  assert.match(html, /href="\/courses\/one\/"/);
  assert.match(html, /<b>rows<\/b>/, 'no project yet: what was built stays');
  assert.doesNotMatch(html, /elsewhere\.example|bad\.example|javascript:|old kind|before/);
});

test('the first page stands when nobody answers', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('away');
  });
  const found = await worker.fetch(new Request(`${HOME}/`), {
    ...homeEnv,
    WORKS: { fetch: async () => new Response('null', { status: 503 }) },
  });
  assert.equal(found.status, 200);
  assert.match(await found.text(), /<p>before<\/p>[\s\S]*<b>rows<\/b>/);
});

test('the first page shows the last answer while a new one is slow', async (t) => {
  const held = new Map<string, Response>();
  const store = {
    match: async ({ url }: Request) => held.get(url)?.clone(),
    put: async ({ url }: Request, answer: Response) => void held.set(url, answer),
  };
  Object.defineProperty(globalThis, 'caches', { value: { default: store }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'caches'));
  t.mock.method(globalThis, 'fetch', async () => new Response(FEED));
  const first = await worker.fetch(new Request(`${HOME}/`), homeEnv);
  assert.match(await first.text(), /courses\/one/);
  t.mock.method(Date, 'now', () => new Date().getTime() + 3_600_000);
  const never = { fetch: () => new Promise<Response>(() => {}) };
  const later = await worker.fetch(new Request(`${HOME}/`), { ...homeEnv, WORKS: never });
  assert.match(await later.text(), /courses\/one/);
});

// ---- counting (edge/pulse.js)
test('PostHog is asked through the site, without a session, and only what it needs', async (t) => {
  const asked: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    return new Response('{}', { headers: { 'set-cookie': 'a=b' } });
  });
  const answer = await worker.fetch(
    new Request(`${HOME}/pulse/i/v0/e/?ip=0`, {
      method: 'POST',
      body: '{}',
      headers: { cookie: '__Host-access=x', authorization: 'y', 'cf-connecting-ip': '192.0.2.1' },
    }),
    env,
  );
  assert.equal(answer.headers.get('set-cookie'), null);
  assert.equal(asked[0]!.url, 'https://eu.i.posthog.com/i/v0/e/?ip=0');
  const sent = new Headers(asked[0]!.init.headers);
  assert.deepEqual(
    [sent.get('cookie'), sent.get('authorization'), sent.get('x-forwarded-for')],
    [null, null, '192.0.2.1'],
  );
  await worker.fetch(new Request(`${HOME}/pulse/static/1.468.0/array.js`), env);
  assert.equal(asked[1]!.url, 'https://eu-assets.i.posthog.com/static/1.468.0/array.js');
  for (const path of ['/pulse/', '/pulse/api/projects/', '/pulse/other/x'])
    assert.equal((await worker.fetch(new Request(HOME + path), env)).status, 404, path);
  assert.equal(asked.length, 2);
});
