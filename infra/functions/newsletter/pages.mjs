/**
 * The two small pages the API shows itself: the one with the button that stops the emails, and
 * the one for a link that is not whole. Everything else is a page of the site.
 * Each comes with its Content-Security-Policy, which allows its own styles by hash and no more.
 */
import { createHash } from 'node:crypto';
import { DARK, LIGHT, escapeHtml } from './email.mjs';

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
const HASH = createHash('sha256').update(STYLE, 'utf8').digest('base64');
const POLICY = [
  "default-src 'none'",
  `style-src 'sha256-${HASH}'`,
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** @param {string} title @param {string} content */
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

/** @param {{ siteName: string }} settings */
export const leavePage = (settings) =>
  wrap(
    'Stop the emails',
    // No action: the form goes back to its own address, which holds the key.
    `<p>Press the button and your address is deleted from the ${escapeHtml(settings.siteName)} list.</p>
<form method="post"><button type="submit">Stop the emails</button></form>`,
  );

/** @param {{ contactAddress: string }} settings */
export const brokenLinkPage = (settings) => {
  const address = escapeHtml(settings.contactAddress);
  return wrap(
    'This link is not whole',
    `<p>Part of the address is missing. Open the link in the email again, or write to <a href="mailto:${address}">${address}</a> and your address will be taken off the list.</p>`,
  );
};
