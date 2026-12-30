/**
 * The one look every email has, in the look of the design system (https://design.imswarnil.com): its
 * seven greys, the reader's own typeface, one ink button, plain words. No pictures and nothing that
 * tells the sender the email was opened.
 *
 * An email is words plus a kind. The kind says why somebody gets it and how it is stopped, so no
 * template can forget either. The words of the journeys and announcements are in the messages table
 * (messages/defaults.mjs has the first ones); those about comments are in community/email.mjs.
 * scripts/preview-emails.mjs shows them all.
 *
 * Mail programs know neither tokens nor stylesheets, so the values are written out here, the
 * layout is a table and the styles sit on the elements. The block in <head> turns the colours
 * for a dark theme, in the programs that read it.
 */

/** The design system's greys, light and dark (apps/web/src/styles/swarnil/tokens.css). */
export const LIGHT = {
  bg: '#ffffff',
  ink: '#111112',
  ink2: '#52535a',
  ink3: '#6e6f76',
  line: '#e8e8eb',
};
export const DARK = {
  bg: '#0d0d0e',
  ink: '#f4f4f5',
  ink2: '#a9aab1',
  ink3: '#85868d',
  line: '#26262a',
};
const FONT =
  "-apple-system, system-ui, 'Segoe UI', Roboto, 'Helvetica Neue', 'Noto Sans', Arial, sans-serif";

/** @param {string} value */
export const escapeHtml = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const e = escapeHtml;

/**
 * @typedef {{ authorName: string, siteName: string, siteAddress: string, contactAddress: string }} Sender
 * @typedef {'list' | 'comment' | 'contact' | 'owner'} Kind
 *   list     to everybody on the list: journeys, a new video, a new post
 *   comment  to somebody about their own comment
 *   contact  the one answer to the contact form
 *   owner    to the owner of the site
 * @typedef {{ subject: string, text: string, html: string, headers: Record<string, string> }} Email
 */

/** Why somebody gets it. True for everybody on the list: people came by the form, the blog and the login. */
const WHY = {
  list: (/** @type {string} */ site) =>
    `You get this because this address was given to ${site}, its blog or its login page to get news by email. If that was not you, stop the emails and your address is deleted.`,
  comment: (/** @type {string} */ site) =>
    `You get this because you wrote a comment with your account on ${site}.`,
  contact: (/** @type {string} */ site) =>
    `You get this because your address was typed into the contact form on ${site}. If that was not you, there is nothing to do: this did not put you on any list.`,
  owner: (/** @type {string} */ site) => `Sent by ${site} to its owner.`,
};

/**
 * @param {{
 *   kind: Kind, subject: string, opening: string, lines?: string[], quote?: string,
 *   button?: { text: string, url: string } | null, leave?: string,
 * }} words  quote: what somebody else wrote. leave: the address that stops emails like this one
 * @param {Sender} sender
 * @returns {Email}
 */
export function letter({ kind, subject, opening, lines = [], quote, button, leave }, sender) {
  // More than one of these can come, so they never go out without a way to stop them.
  if ((kind === 'list' || kind === 'comment') && !leave) throw new Error('No way out.');
  const { authorName, siteName, siteAddress, contactAddress } = sender;
  const toOwner = kind === 'owner';
  const why = WHY[kind](siteName);
  const privacy = `${siteAddress}/privacy/`;
  const questions = `Questions go to ${contactAddress}.`;

  const text = [
    subject,
    '',
    opening,
    '',
    ...lines.flatMap((line) => [line, '']),
    ...(quote ? [...quote.split('\n').map((line) => `> ${line}`), ''] : []),
    ...(toOwner ? [] : [authorName, '']),
    ...(button ? [`${button.text}: ${button.url}`, ''] : []),
    '---',
    why,
    ...(leave ? [`Stop these emails: ${leave}`] : []),
    ...(toOwner ? [] : [`What happens to your address: ${privacy}`, questions]),
    '',
  ].join('\n');

  const paragraph = (/** @type {string} */ line, /** @type {'ink' | 'ink2'} */ colour) =>
    `<p class="${colour}" style="margin:0 0 16px;font-size:17px;line-height:1.6;color:${LIGHT[colour]}">${e(line)}</p>`;
  const link = (/** @type {string} */ url, /** @type {string} */ words) =>
    `<a href="${e(url)}" style="color:${LIGHT.ink3}">${words}</a>`;
  const body = [
    paragraph(opening, 'ink'),
    ...lines.map((line) => paragraph(line, 'ink2')),
    ...(quote
      ? [
          `<p class="ink line" style="margin:0 0 16px;padding-left:16px;border-left:2px solid ${LIGHT.line};font-size:17px;line-height:1.6;color:${LIGHT.ink}">${e(quote).replaceAll('\n', '<br>')}</p>`,
        ]
      : []),
    ...(toOwner ? [] : [paragraph(authorName, 'ink')]),
    ...(button
      ? [
          `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:32px"><tr>
<td class="tile" style="border-radius:999px;background-color:${LIGHT.ink}"><a class="tile" href="${e(button.url)}" style="display:inline-block;padding:14px 22px;border-radius:999px;font-size:15px;font-weight:600;line-height:1;text-decoration:none;color:${LIGHT.bg}">${e(button.text)}</a></td>
</tr></table>`,
        ]
      : []),
  ].join('\n');
  const foot = [
    e(why),
    [
      ...(leave ? [link(leave, 'Stop these emails')] : []),
      ...(toOwner ? [] : [link(privacy, 'What happens to your address')]),
    ].join(' &nbsp; '),
    toOwner ? '' : e(questions),
  ]
    .filter(Boolean)
    .join('<br><br>\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${e(subject)}</title>
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
@media (prefers-color-scheme: dark) {
  .bg { background-color: ${DARK.bg} !important; }
  .ink { color: ${DARK.ink} !important; }
  .ink2 { color: ${DARK.ink2} !important; }
  .ink3, .ink3 a { color: ${DARK.ink3} !important; }
  .line { border-color: ${DARK.line} !important; }
  .tile { background-color: ${DARK.ink} !important; color: ${DARK.bg} !important; }
}
</style>
</head>
<body class="bg" style="margin:0;padding:0;background-color:${LIGHT.bg}">
<div style="display:none;max-height:0;overflow:hidden">${e(opening)}</div>
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${LIGHT.bg}">
<tr><td align="center" style="padding:40px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;font-family:${FONT}">
<tr><td align="left" style="padding:0 0 40px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="tile" width="40" height="40" align="center" valign="middle" style="width:40px;height:40px;border-radius:11px;background-color:${LIGHT.ink};color:${LIGHT.bg};font-size:25px;font-weight:800;line-height:40px">S</td>
<td class="ink" style="padding-left:12px;font-size:26px;font-weight:700;letter-spacing:-0.03em;line-height:40px;color:${LIGHT.ink}">swarnil</td>
</tr></table>
</td></tr>
<tr><td align="left">
<h1 class="ink" style="margin:0 0 16px;font-size:30px;line-height:1.2;letter-spacing:-0.02em;font-weight:700;color:${LIGHT.ink}">${e(subject)}</h1>
${body}
</td></tr>
<tr><td align="left" style="padding:40px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="line ink3" style="padding:20px 0 0;border-top:1px solid ${LIGHT.line};font-size:13px;line-height:1.6;color:${LIGHT.ink3}">
${foot}
</td></tr></table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;

  return {
    subject,
    text,
    html,
    // The "unsubscribe" button that mail programs show beside the sender (RFC 8058).
    headers: leave
      ? {
          'List-Unsubscribe': `<${leave}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        }
      : {},
  };
}
