/** The bar that every project shares. How it behaves in a page is tried in a browser. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { barHtml, type Place } from '../src/bar/html.ts';
import { barScript, ownCss } from '../src/bar/script.ts';
import data from '../site.json' with { type: 'json' };

const places = data.bar as Place[];

test('the owner’s five places in order, the theme, and a way in that needs no script', () => {
  const html = barHtml(places, { login: 'https://login.example', current: '/about/' });
  const nav = /<nav class="sw-nav".*?<\/nav>/.exec(html)![0];
  assert.deepEqual(
    [...nav.matchAll(/<\/svg>([^<]+)<\/a>/g)].map(([, name]) => name),
    ['Videos', 'Blog', 'Courses', 'Projects', 'About'],
  );
  assert.match(nav, /href="https:\/\/blog\.imswarnil\.com\/"/);
  assert.match(nav, /href="\/about\/" aria-current="page"/);
  assert.match(html, /aria-label="Light or dark"/);
  assert.match(html, /href="https:\/\/login\.example\/"[^>]*>.*Sign in/);
  assert.doesNotMatch(barHtml(places), /Sign in/);
  const quiet = barHtml(places, { login: 'https://login.example', quiet: true });
  assert.match(quiet, /<a [^>]*data-quiet hidden>/);
  assert.doesNotMatch(barHtml([{ ...places[0]!, name: '<b>', path: '/"x' }]), /<b>|"x"/);
});

test('its rules are its own: no :root, and no size that the page can change', () => {
  const css = ownCss([
    ':root { --a: 1.5rem } /* x */ .b { margin: 0 .5rem -0.25rem }',
    '@media (min-width: 60rem) { .c { top: 2rem } }',
  ]);
  assert.equal(
    css,
    ':host { --a: 24px } .b { margin: 0 8px -4px } @media (min-width: 60rem) { .c { top: 32px } }',
  );
});

test('the pieces make one script, with nothing left over from being modules', () => {
  const script = barScript({
    html: '<p>',
    css: ['.a{}'],
    embed: 'out(HTML_TEXT, PLACES.length, PROJECTS[0], typeof wire);',
    wire: 'export function wire() {}',
    places,
    projects: ['https://a.example'],
  });
  const said: unknown[] = [];
  runInNewContext(script, { out: (...all: unknown[]) => said.push(...all) });
  assert.deepEqual(said, ['<p>', 5, 'https://a.example', 'function']);
});
