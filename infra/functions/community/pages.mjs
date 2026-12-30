/**
 * The small pages a plain form ends on, for a browser that runs no script, and the one with the
 * button that stops the emails. Same look and same strict policy as newsletter/pages.mjs.
 */
import { createHash } from 'node:crypto';
import { DARK, escapeHtml, LIGHT } from '../newsletter/email.mjs';

const STYLE = `
:root{color-scheme:light dark;--bg:${LIGHT.bg};--ink:${LIGHT.ink};--ink-2:${LIGHT.ink2}}
@media (prefers-color-scheme:dark){:root{--bg:${DARK.bg};--ink:${DARK.ink};--ink-2:${DARK.ink2}}}
body{margin:0;min-height:100svh;display:grid;align-items:center;background:var(--bg);color:var(--ink);font:1.0625rem/1.6 ui-sans-serif,-apple-system,system-ui,'Segoe UI',Roboto,'Helvetica Neue','Noto Sans',Arial,sans-serif}
main{box-sizing:border-box;width:100%;max-width:43rem;margin:0 auto;padding:2.5rem 1.5rem}
h1{margin:0 0 1rem;font-size:clamp(2rem,1.45rem + 2.2vw,2.75rem);line-height:1.1;letter-spacing:-0.02em}
p{margin:0 0 1.5rem;color:var(--ink-2)}
a{color:var(--ink)}
button{height:2.75rem;padding:0 1.1875rem;border:0;border-radius:999px;background:var(--ink);color:var(--bg);font-family:inherit;font-size:0.9375rem;font-weight:600;line-height:1;cursor:pointer}
:focus-visible{outline:2px solid var(--ink);outline-offset:3px}
`;
const POLICY = [
  "default-src 'none'",
  `style-src 'sha256-${createHash('sha256').update(STYLE, 'utf8').digest('base64')}'`,
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** @param {string} title @param {string} content  already escaped */
const wrap = (title, content) => ({
  policy: POLICY,
  html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
${content}
</main>
</body>
</html>
`,
});

const BACK = 'Go back in your browser: what you typed is usually still there.';

/** What can be said, by its name in the address. Nothing from the address itself is shown. @type {Record<string, [title: string, text: string]>} */
const WORDS = {
  sent: ['Thank you', 'Your message arrived.'],
  waiting: ['Thank you', 'It is shown on the page once I have read it.'],
  deleted: ['Deleted', 'Your comment is gone.'],
  saved: ['Saved', 'Your choice is kept.'],
  off: ['These emails are off', 'You get no more emails about your comments.'],
  signin: ['Log in first', `This needs an account. ${BACK}`],
  name: ['The name does not work', `Use letters and spaces, up to 40. ${BACK}`],
  email: ['The address does not work', `Check your email address. ${BACK}`],
  text: ['The text does not work', `It is empty or too long. ${BACK}`],
  parent: ['That comment is gone', 'It cannot be replied to any more.'],
  gone: ['Nothing to delete', 'That comment is not there, or it is not yours.'],
  limit: ['Too much for now', `Try again tomorrow. ${BACK}`],
  failed: ['That did not work', `Nothing was kept. ${BACK}`],
  broken: [
    'This link is not whole',
    'Part of the address is missing. Open the link in the email again.',
  ],
};
const UNKNOWN = ['page', 'reaction', 'kind', 'emails'];

/** @param {string} what @param {{ contactAddress: string, siteAddress: string }} settings */
export function donePage(what, { contactAddress, siteAddress }) {
  const key = UNKNOWN.includes(what) ? 'failed' : what;
  if (!Object.hasOwn(WORDS, key)) return null;
  const [title, text] = WORDS[key];
  const address = escapeHtml(contactAddress);
  const links = [
    ...(key === 'signin' ? [`<a href="${siteAddress}/login/">Log in</a>`] : []),
    // In full: this page is also shown on the login's host.
    `<a href="${siteAddress}/">Go to the first page</a>`,
    ...(['limit', 'failed', 'broken'].includes(key)
      ? [`<a href="mailto:${address}">${address}</a>`]
      : []),
  ];
  return wrap(title, `<p>${escapeHtml(text)}</p>\n<p>${links.join(' &nbsp; ')}</p>`);
}

/** No action: the form goes back to its own address, which holds the key. */
export const offPage = () =>
  wrap(
    'Stop these emails',
    `<p>Press the button and you get no more emails about your comments. Your comments stay.</p>
<form method="post"><button type="submit">Stop these emails</button></form>`,
  );
