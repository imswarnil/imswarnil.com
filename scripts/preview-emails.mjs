/**
 * Writes every email the site can send to a new folder outside the repo, with made-up people, and
 * says where:  npm run emails
 * It sends nothing and asks AWS nothing. The words of the journeys are the first ones
 * (infra/functions/messages/defaults.mjs): what the owner changed since is in the console.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  approvedEmail,
  noticeEmail,
  receiptEmail,
  replyEmail,
} from '../infra/functions/community/email.mjs';
import { DEFAULT_JOURNEYS, NEW_POST, NEW_VIDEO } from '../infra/functions/messages/defaults.mjs';
import { destination, listEmail } from '../infra/functions/messages/email.mjs';
import { escapeHtml } from '../infra/functions/newsletter/email.mjs';

const SITE = 'https://site.example';
const sender = {
  authorName: 'A. Writer',
  siteName: 'site.example',
  siteAddress: SITE,
  contactAddress: 'contact@site.example',
  consoleAddress: 'https://admin.site.example/',
};
/** @type {Record<string, import('../infra/functions/messages/email.mjs').About>} */
const ABOUT = {
  [NEW_VIDEO]: {
    title: 'A week in the mountains',
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
  },
  [NEW_POST]: {
    title: 'What I learned from writing every day for a year & a bit',
    excerpt: 'The first month was hard. Then it was a habit, and the habit did the rest.',
    url: 'https://blog.site.example/blog/what-i-learned/',
  },
};

/** Every email there is, by name. @returns {Record<string, import('../infra/functions/newsletter/email.mjs').Email>} */
export function everyEmail() {
  const leave = `${SITE}/api/v1/unsubscribe/?id=1&t=2`;
  const own = { link: `${SITE}/guestbook/`, off: `${SITE}/api/v1/community/emails/off?id=1&t=2` };
  const from = { name: 'Ana', email: 'ana@example.com', text: 'Hello,\nis this <b>bold</b>?' };
  const steps = DEFAULT_JOURNEYS.flatMap(({ id, steps }) => steps.map((step) => ({ id, step })));
  return {
    ...Object.fromEntries(
      steps.map(({ id, step }) => {
        const about = ABOUT[id];
        const link = step.buttonText ? destination(step.buttonUrl, SITE, about?.url) : null;
        return [`${id}-${step.n}`, listEmail({ step, about, link, leave }, sender)];
      }),
    ),
    'comment-shown': approvedEmail(own, sender),
    'comment-reply': replyEmail(own, sender),
    'contact-answer': receiptEmail(sender),
    'owner-comment': noticeEmail({ kind: 'comment', page: 'guestbook' }, sender),
    'owner-contact': noticeEmail({ kind: 'contact', from }, sender),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const folder = mkdtempSync(join(tmpdir(), 'imswarnil-emails-'));
  const all = Object.entries(everyEmail());
  for (const [name, { html, text }] of all) {
    writeFileSync(join(folder, `${name}.html`), html);
    writeFileSync(join(folder, `${name}.txt`), text);
  }
  const rows = all.map(
    ([name, { subject }]) =>
      `<h2>${name}: ${escapeHtml(subject)} <a href="${name}.txt">text</a></h2>
<iframe src="${name}.html" title="${name}"></iframe>`,
  );
  writeFileSync(
    join(folder, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>Every email</title>
<style>body{font:16px system-ui;margin:24px}iframe{width:100%;max-width:720px;height:760px;border:1px solid #ccc}</style>
${rows.join('\n')}\n`,
  );
  console.log(`${all.length} emails. Open ${join(folder, 'index.html')}`);
}
