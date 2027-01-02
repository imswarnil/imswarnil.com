/** The bar that every project shares. How it behaves in a page is tried in a browser. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { barHtml, type Place } from '../src/bar/html.ts';
import { barScript, ownCss } from '../src/bar/script.ts';
import data from '../site.json' with { type: 'json' };

const places = data.bar as Place[];

test('the owner’s six places in order, the theme, and a way in that needs no script', () => {
  const html = barHtml(places, { login: 'https://login.example', current: '/about/' });
  // The row, and the same places on a phone.
  for (const name of ['sw-nav', 'sw-bar-places']) {
    const nav = new RegExp(`<nav class="${name}".*?</nav>`).exec(html)![0];
    assert.deepEqual(
      [...nav.matchAll(/data-name="([^"]+)"/g)].map(([, said]) => said),
      ['Home', 'Videos', 'Blog', 'Courses', 'Projects', 'About'],
    );
    assert.match(nav, /href="https:\/\/blog\.imswarnil\.com\/"/);
    assert.match(nav, /data-name="About" aria-current="page"/);
    assert.equal(nav.match(/aria-current/g)?.length, 1, 'no other place is where you are');
  }
  const at = (current: string) =>
    [...barHtml(places, { current }).matchAll(/data-name="([^"]+)" aria-current="(\w+)"/g)]
      .slice(0, 1)
      .map(([, name, how]) => `${name} ${how}`)[0];
  assert.equal(at('/'), 'Home page');
  assert.equal(at('/videos/one/'), 'Videos true');
  assert.equal(at('/resume/'), 'About true');
  assert.equal(at('/privacy/'), undefined);
  assert.match(html, /aria-label="Light or dark"/);
  assert.match(html, /href="https:\/\/login\.example\/" aria-label="Sign in"/);
  assert.doesNotMatch(barHtml(places), /Sign in/);
  assert.match(html, /data-me hidden>.*href="https:\/\/login\.example\/dashboard\/"/);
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
  assert.deepEqual(said, ['<p>', 6, 'https://a.example', 'function']);
});
