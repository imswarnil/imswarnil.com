/** A course that was planned, and the parts of a lesson: what the site makes of what the console sends. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asPart, mixed, quiz } from '../../../edge/lesson.js';
import worker from '../../../edge/worker.js';

const HOME = 'https://imswarnil.com';
const FOOT =
  '<form class="sw-widget" method="post" action="/api/v1/subscribe/"><input id="foot-email"></form>';
const shell = (foot: string) =>
  `<!DOCTYPE html><html><head><title>A</title><meta http-equiv="content-security-policy" content="script-src 'self'"><meta name="description" content="b"><link rel="canonical" href="${HOME}/shell/"><meta name="robots" content="noindex, nofollow"><meta property="og:title" content="A"><meta property="og:description" content="b"><meta property="og:url" content="x"></head><body class="site"><main id="main">x</main>${foot}</body></html>`;
const work = {
  title: 'Queries',
  slug: 'queries',
  line: 'Ask a table',
  image: '',
  alt: '',
  tags: [],
  words: 'x',
  blocks: [
    { type: 'faq', items: [{ name: 'Is it free?', html: 'Yes.' }] },
    { type: 'letter', title: '', line: '' },
    { type: 'advert', unit: 'article' },
  ],
  sample: false,
  updatedAt: '2026-12-31T00:00:00.000Z',
  level: 'beginner',
  who: 'People with <spreadsheets>',
  learn: ['Write a query'],
  needs: [],
  weeks: 3,
  hours: 2,
};
const inList = (slug: string) => ({ title: slug, slug, kind: 'text', minutes: 5, seconds: 0 });
const sections = [
  { name: 'Now', goal: 'Read a table', opens: '', lessons: [inList('first'), inList('second')] },
  { name: 'Later', goal: '', opens: '2099-01-01', lessons: [inList('third')] },
];
const lesson = {
  ...inList('second'),
  updatedAt: work.updatedAt,
  video: 'https://www.youtube.com/watch?v=abcdefghijk',
  seconds: 90,
  words: 'x',
  blocks: [{ type: 'code', language: 'sql', file: 'a.sql', text: 'SELECT 1;' }],
  goal: 'Write a query.',
  serves: ['Write a query'],
  parts: ['try', 'read', 'check', 'files', 'watch'],
  task: {
    steps: ['Open <it>'],
    done: 'Two rows',
    solution: [{ type: 'text', html: 'Like this' }],
    minutes: 8,
  },
  questions: [
    { type: 'many', ask: 'Which?', answers: ['a', 'b', 'c'], rights: [0, 2], why: 'So.' },
    { type: 'truth', ask: 'Is it?', answers: [], right: 1, why: '' },
    { type: 'order', ask: 'Order', answers: ['one', 'two', 'three'], why: '' },
    { type: 'short', ask: 'Say', answers: [], model: 'A "good" one', why: '', hints: ['Think'] },
    { ask: 'Old?', answers: ['a', 'b'], right: 1, why: 'Because.' },
  ],
  files: [{ name: 'The table', address: 'https://library.imswarnil.com/f/a.csv' }],
};
const ADS = {
  ads: true,
  adClient: `ca-pub-${'1'.repeat(16)}`,
  adUnits: { article: '1234567890', display: '', feed: '' },
  adPlaces: [],
};
const page = async (path: string, foot = FOOT, site: unknown = null) => {
  const answers: Record<string, unknown> = {
    'course/queries': { work, draft: false, sections },
    'course/queries/second': { work, draft: false, sections, lesson },
    course: { works: [{ ...work, lessons: 2, minutes: 10 }] },
    settings: { settings: { site } },
  };
  const answer = await worker.fetch(new Request(HOME + path), {
    HOME,
    WORKS: {
      fetch: async (address: string) => {
        const found = answers[address.replace('https://library.imswarnil.com/works/', '')];
        return found ? Response.json(found) : new Response('null', { status: 404 });
      },
    },
    ASSETS: { fetch: async () => new Response(shell(foot)) },
  });
  return answer.text();
};
const graph = (html: string) =>
  JSON.parse(/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!)['@graph'] as Record<
    string,
    unknown
  >[];

test('a planned course says who it is for, what they can do, and when a unit opens', async () => {
  const html = await page('/courses/queries/');
  assert.match(html, /What you can do at the end<\/h2>/);
  assert.match(html, /People with &#60;spreadsheets&#62;/);
  assert.match(html, /2 h a week, 3 weeks/);
  assert.match(html, /site-unit-goal">Read a table/);
  assert.match(html, /Opens on 1 Jan 2099/);
  assert.ok(!html.includes('/courses/queries/third/'), 'a closed lesson is no link');
  assert.ok(!html.includes('Every lesson is open'));
  assert.match(html, /<progress id="done" value="0" max="2">/);
  const data = graph(html);
  assert.deepEqual(data.find((one) => one['@type'] === 'Course')!.teaches, ['Write a query']);
  assert.ok(data.some((one) => one['@type'] === 'FAQPage'));
});

test('a course from before says what it always said', async () => {
  const before = { ...work, who: undefined, weeks: undefined, hours: undefined };
  const { coursePage } = await import('../../../edge/works.js');
  const { settled } = await import('../../../edge/settings.js');
  const { main } = coursePage(
    { work: before, draft: false, sections: [{ name: '', lessons: [inList('first')] }] },
    '',
    settled('course', null),
    settled('site', null),
  );
  assert.match(main, /What you will learn<\/h2>/);
  assert.match(main, /Every lesson is open/);
});

test('a lesson has its goal, and its parts in the order of its teacher', async () => {
  const html = await page('/courses/queries/second/');
  assert.match(html, /After this lesson you can write a query\.<\/p>/);
  const places = ['id="try"', 'SELECT 1;', 'id="check"', 'id="files"', 'data-youtube="abc'].map(
    (one) => html.indexOf(one),
  );
  assert.ok(places.every((at) => at > 0));
  assert.deepEqual(
    places,
    places.toSorted((a, b) => a - b),
  );
  assert.match(html, /<li>Open &#60;it&#62;<\/li>/);
  assert.match(html, /<details class="sw-fold site-solution">/);
  assert.match(html, /<isw-code[^>]*>.*a\.sql/);
  assert.ok(!html.includes('rel="next"'), 'the next one is still closed');
  assert.ok(!/ style="/.test(html), 'the policy of the site lets no style attribute do anything');
});

test('each kind of question has its rule, and its answer without a script', () => {
  const html = quiz(lesson.questions);
  assert.match(html, /data-rights="0 2"/);
  assert.match(html, /The answer: a, c\. So\./);
  assert.match(html, /The answer: False\./);
  assert.match(html, /The answer: one, two, three\./);
  assert.match(html, /data-model><b>A good answer<\/b><p>A &#34;good&#34; one/);
  assert.match(html, /A hint<\/summary><p>Think/);
  assert.match(html, /data-right="1"><legend class="sw-label">5\. Old\?/);
  assert.equal(quiz([]), '');
});

test('what is to be put in order never comes in the right one', () => {
  for (const words of ['a', 'Put them in order', 'Zwölf', '', 'x'.repeat(300)])
    for (const n of [2, 3, 5, 8]) {
      const made = mixed(
        Array.from({ length: n }, (_, i) => `n${i}`),
        words,
      );
      assert.deepEqual(
        made.map(([, at]) => at).toSorted((a, b) => a - b),
        [...Array(n).keys()],
      );
      assert.ok(made.some(([, at], i) => at !== i));
      assert.deepEqual(made, mixed(made.toSorted((a, b) => a[1] - b[1]).map(([w]) => w), words)); // prettier-ignore
    }
});

test('a goal stands inside a sentence', () => {
  assert.equal(asPart('Write a query.'), 'write a query');
  assert.equal(asPart('SQL by heart'), 'SQL by heart');
});

test('the newsletter in a text is a form only where the site has one', async () => {
  const html = await page('/courses/queries/');
  assert.match(
    html,
    /<div class="b-letter">.*<form method="post" action="\/api\/v1\/subscribe\/">.*id="letter-1"/,
  );
  const without = await page('/courses/queries/', '');
  assert.ok(!without.includes('b-letter') && !without.includes('<!--letter-->'));
});

test('an advert in a text is there only where adverts are on', async () => {
  assert.ok(!(await page('/courses/queries/')).includes('data-sw-ad="'));
  assert.match(
    await page('/courses/queries/', FOOT, ADS),
    /sw-ad-article"[^>]*data-sw-ad="1234567890"/,
  );
});
