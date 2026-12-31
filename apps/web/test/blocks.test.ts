/** Texts made of blocks, and the questions of a video, as the site draws them. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromMarkdown } from '../../../edge/blocks.js';
import { DEFAULTS, settled } from '../../../edge/settings.js';
import { FIRST, videoPage } from '../../../edge/videos.js';
import { texted, written } from '../../../edge/works.js';

const none = settled('site', null);
const page = (more: object) =>
  videoPage({ work: { ...FIRST[0]!, ...more }, draft: false }, [], DEFAULTS.video, none);
const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

test('a text in Markdown says the same once it is blocks', () => {
  const words = [
    '## A part',
    'Some **strong** words and [a link](https://example.com).',
    '- one\n- two\n  - deeper',
    '1. first\n2. second',
    '> Said by somebody',
    '```js\nconst a = "<b>";\n```',
    '| A | B |\n| --- | --- |\n| 1 | 2 |',
    '![What it shows](https://library.imswarnil.com/f/a.png "Under it")',
  ].join('\n\n');
  const now = texted({ words, blocks: fromMarkdown(words) });
  // The bar over the code says its language, which Markdown keeps to itself.
  assert.equal(plain(now.replace(/<div class="b-code-bar">.*?<\/div>/, '')), plain(written(words)));
  for (const tag of ['h2', 'ul', 'ol', 'blockquote', 'pre', 'table', 'strong'])
    assert.match(now, new RegExp(`<${tag}[ >]`), tag);
  assert.match(now, /<img src="https:\/\/library\.imswarnil\.com\/f\/a\.png" alt="What it shows"/);
});

test('without blocks it is Markdown as before, and nothing is nothing', () => {
  assert.equal(texted({ words: 'Hello' }), written('Hello'));
  assert.equal(texted({ words: 'Hello', blocks: [] }), written('Hello'));
  assert.equal(texted({ words: '' }), '');
});

test('blocks that came from anywhere else are cleaned here too', () => {
  const html = texted({
    words: '',
    blocks: [
      { type: 'text', html: '<img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a>' },
      { type: 'heading', level: 2, html: '<script>alert(1)</script>Title' },
      { type: 'image', src: 'https://evil.example/a.png', alt: '"><script>' },
      { type: 'button', words: '<b>Go</b>', href: 'javascript:alert(1)', ink: true },
      { type: 'youtube', id: '"><script>', caption: '' },
      {
        type: 'html',
        html: '<iframe src="https://evil.example"></iframe><p onclick="x()">Fine</p>',
      },
      {
        type: 'section',
        ground: '"><script>',
        kids: [{ type: 'text', html: '<svg/onload=x()>In' }],
      },
      { type: 'nothing-known', html: '<script>x</script>' },
      null,
      'words',
    ],
  });
  const tags = (html.match(/<[a-z][^>]*>/gi) ?? []).join('\n');
  assert.doesNotMatch(tags, /<(script|iframe|object|style)|\son\w+=|javascript:|evil\.example/i);
  assert.match(html, /Fine/);
});

test('a video in a text waits for a press, and its picture comes through this site', () => {
  const html = texted({
    words: '',
    blocks: [{ type: 'youtube', id: 'Q9DOOU5oHMk', caption: 'It' }],
  });
  assert.match(html, /src="\/thumb\/Q9DOOU5oHMk\.jpg"/);
  assert.match(html, /data-youtube="Q9DOOU5oHMk"/);
  assert.doesNotMatch(html, /<iframe|ytimg/);
});

test('answered questions stand on the page and in its data; an empty answer does not', () => {
  const { main, data } = page({
    questions: [
      { question: 'How <b>long</b>?', answer: 'Three months.\n\nOr\nfour.', at: '2026-12-31' },
      { question: 'Not answered?', answer: '', at: '' },
    ],
  });
  assert.match(main, /Questions and answers/);
  assert.match(main, /How &#60;b&#62;long/);
  assert.match(main, /<p>Three months\.<\/p><p>Or<br>four\.<\/p>/);
  assert.doesNotMatch(main, /Not answered/);
  const faq = data!.find((one) => one['@type'] === 'FAQPage') as { mainEntity: unknown[] };
  assert.equal(faq.mainEntity.length, 1);
  const without = page({});
  assert.doesNotMatch(without.main, /Questions and answers/);
  assert.equal(without.data!.length, 1);
});

test('the console and the site ask for an icon by the same size, and the map keeps its own names', () => {
  const html = texted({
    words: '',
    blocks: [
      { type: 'work', kind: 'course', title: 'A', slug: 'a' },
      { type: 'compare', items: [{ name: 'A', good: ['b'] }] },
      { type: 'map', places: [{ name: 'Budapest', lat: 47.5, lng: 19 }] },
    ],
  });
  assert.match(html, /class="sw-icon sw-icon-lg"/);
  assert.match(html, /class="sw-icon sw-icon-sm"/);
  assert.ok(!html.includes('sw-icon-sw-'));
  // data-place is the course's own: where somebody stopped (scripts/lessons.ts).
  assert.match(html, /<li data-stop="0"><b>Budapest/);
  assert.ok(!html.includes('data-place'));
});
