import assert from 'node:assert/strict';
import { test } from 'node:test';
import { letter } from '../functions/newsletter/email.mjs';
import { everyEmail } from '../../scripts/preview-emails.mjs';

const sender = {
  authorName: '<b>A</b>',
  siteName: 'site.example',
  siteAddress: 'https://site.example',
  contactAddress: 'contact@site.example',
};
const all = Object.entries(everyEmail());

test('every email that ships: both forms, plain words, nothing that tracks opens', () => {
  assert.equal(all.length, 10);
  for (const [name, { subject, text, html }] of all) {
    assert.ok(text.startsWith(`${subject}\n`), name);
    assert.ok(!/<img|<script|url\(|http:\/\//.test(html), name);
    assert.ok(!/[–—!]/.test(text), 'no dashes and no exclamation marks');
    assert.ok(!/[{}]/.test(text), 'every blank is filled in');
    assert.ok(Buffer.byteLength(html) < 100_000, 'mail programs cut longer ones');
  }
});

test('what goes to many can be stopped with one press, and says so in the same words', () => {
  const list = all.filter(([name]) => /^(welcome|new)-/.test(name));
  assert.equal(list.length, 5);
  for (const [, { text, html, headers }] of [
    ...list,
    ...all.filter(([name]) => name.startsWith('comment-')),
  ]) {
    const leave = headers['List-Unsubscribe'].slice(1, -1);
    assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.ok(text.includes(`Stop these emails: ${leave}`));
    assert.ok(html.includes(leave.replaceAll('&', '&amp;')));
  }
  // Some came by the form, some by the login, and some from the blog's own list.
  for (const [, { text }] of list) {
    assert.ok(text.includes('its blog or its login page'));
    assert.ok(!text.includes('typed into the form'));
  }
  for (const kind of ['list', 'comment'] as const)
    assert.throws(() => letter({ kind, subject: 's', opening: 'o' }, sender));
});

test('everything that is put in is escaped', () => {
  const { html } = letter(
    {
      kind: 'list',
      subject: '<b>1</b>',
      opening: '<b>2</b>',
      lines: ['<b>3</b>'],
      quote: '<b>4</b>',
      button: { text: '<b>5</b>', url: 'https://a.example/"><b>' },
      leave: 'https://a.example/?a=1&b="><b>',
    },
    sender,
  );
  assert.ok(!html.includes('<b>'));
});
