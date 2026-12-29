/** The Markdown copy of a page says what the page says. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyName, toMarkdown } from '../scripts/markdown.mjs';

const page = { path: '/a/', title: 'A', modified: '2026-12-29' };
const copy = (main: string) => toMarkdown(`<body><main>${main}</main></body>`, page);

test('headings, words, links and lists', () => {
  const text = copy(
    '<nav>Home</nav><h1>A <span>title</span></h1><p>Go <a href="/b/">there</a>.</p><ul><li>One</li><li>Two</li></ul>',
  );
  assert.ok(
    text.startsWith('# A title\n\nGo [there](https://imswarnil.com/b/).\n\n- One\n- Two\n'),
  );
  assert.ok(text.includes('This page: https://imswarnil.com/a/'));
});

test('a form is named and never copied, and what is hidden stays out', () => {
  const text = copy('<h1>A</h1><p hidden>secret</p><form><label>Name</label></form>');
  assert.ok(!/secret|Name/.test(text));
  assert.match(text, /There is a form for this on the page/);
});

test('rows, facts and a line of years', () => {
  const text = copy(
    '<ul><li><a class="sw-row" href="/x/"><span class="sw-row-name">X</span><span class="sw-row-line">About x</span></a></li></ul>' +
      '<dl><div><dt>Kind</dt><dd>Tool</dd></div></dl>' +
      '<div class="sw-timeline-row"><span class="sw-timeline-when">2018 to 2021</span><span class="sw-timeline-name">Engineer</span><span class="sw-timeline-at">There, Bhopal</span></div>',
  );
  assert.match(text, /- \[X\]\(https:\/\/imswarnil\.com\/x\/\): About x/);
  assert.match(text, /- Kind: Tool/);
  assert.match(text, /- 2018 to 2021: \*\*Engineer\*\*, There, Bhopal/);
});

test('the names of the copies', () => {
  assert.equal(copyName('/'), 'index.md');
  assert.equal(copyName('/contact/'), 'contact.md');
});
