/**
 * The four emails of the community, in the look of the welcome email (newsletter/email.mjs):
 * its greys, one ink button, plain words, no pictures and nothing that tells the sender the email
 * was opened. What somebody wrote is repeated in one of them only: the notice to the owner.
 */
import { DARK, escapeHtml as e, LIGHT } from '../newsletter/email.mjs';

const FONT =
  "-apple-system, system-ui, 'Segoe UI', Roboto, 'Helvetica Neue', 'Noto Sans', Arial, sans-serif";

/**
 * @typedef {import('./core.mjs').Settings} Settings
 * @typedef {{ subject: string, text: string, html: string, headers: Record<string, string> }} Email
 */

/**
 * @param {{ subject: string, lines: string[], quote?: string, button?: { label: string, href: string }, why: string, off?: string }} content
 *   off: the address that stops emails like this one
 * @returns {Email}
 */
function letter({ subject, lines, quote, button, why, off }) {
  const text = [
    subject,
    '',
    ...lines.flatMap((line) => [line, '']),
    ...(quote ? [...quote.split('\n').map((line) => `> ${line}`), ''] : []),
    ...(button ? [`${button.label}: ${button.href}`, ''] : []),
    '---',
    why,
    ...(off ? [`Stop these emails: ${off}`] : []),
    '',
  ].join('\n');
  const paragraph = `margin:0 0 16px;font-size:17px;line-height:1.6;color:${LIGHT.ink2}`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${e(subject)}</title>
<style>
:root { color-scheme: light dark; }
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
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${LIGHT.bg}">
<tr><td align="center" style="padding:40px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;font-family:${FONT}">
<tr><td align="left">
<h1 class="ink" style="margin:0 0 16px;font-size:28px;line-height:1.2;letter-spacing:-0.02em;font-weight:700;color:${LIGHT.ink}">${e(subject)}</h1>
${lines.map((line) => `<p class="ink2" style="${paragraph}">${e(line)}</p>`).join('\n')}
${quote ? `<p class="ink line" style="margin:0 0 16px;padding-left:16px;border-left:2px solid ${LIGHT.line};font-size:17px;line-height:1.6;color:${LIGHT.ink}">${e(quote).replaceAll('\n', '<br>')}</p>` : ''}
${
  button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px"><tr>
<td class="tile" style="border-radius:999px;background-color:${LIGHT.ink}"><a class="tile" href="${e(button.href)}" style="display:inline-block;padding:14px 22px;border-radius:999px;font-size:15px;font-weight:600;line-height:1;text-decoration:none;color:${LIGHT.bg}">${e(button.label)}</a></td>
</tr></table>`
    : ''
}
</td></tr>
<tr><td align="left" style="padding:40px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="line ink3" style="padding:20px 0 0;border-top:1px solid ${LIGHT.line};font-size:13px;line-height:1.6;color:${LIGHT.ink3}">
${e(why)}${off ? `<br><br><a href="${e(off)}" style="color:${LIGHT.ink3}">Stop these emails</a>` : ''}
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
    headers: off
      ? { 'List-Unsubscribe': `<${off}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
      : {},
  };
}

/** @param {{ link: string, off: string }} input @param {Settings} settings */
export const approvedEmail = ({ link, off }, settings) =>
  letter({
    subject: 'Thank you for your comment',
    lines: [`I read what you wrote on ${settings.siteName}, and everybody can see it now.`],
    button: { label: 'Open the page', href: link },
    why: `You get this because you wrote a comment with your account on ${settings.siteName}.`,
    off,
  });

/** @param {{ link: string, off: string }} input @param {Settings} settings */
export const replyEmail = ({ link, off }, settings) =>
  letter({
    subject: 'Somebody replied to your comment',
    lines: [`There is a reply to what you wrote on ${settings.siteName}.`],
    button: { label: 'Read the reply', href: link },
    why: `You get this because you wrote a comment with your account on ${settings.siteName}.`,
    off,
  });

/** Repeats nothing that was typed: see contact() in core.mjs. @param {Settings} settings */
export const receiptEmail = (settings) =>
  letter({
    subject: 'Your message arrived',
    lines: [
      `Thank you for writing to me through ${settings.siteName}. I read every message myself.`,
      settings.authorName,
    ],
    why: `You get this because your address was typed into the contact form on ${settings.siteName}. If that was not you, there is nothing to do: you are on no list.`,
  });

/** @type {Record<string, [subject: string, line: string]>} */
const NOTICES = {
  comment: ['A new comment is waiting', 'Nobody sees it until you approve it.'],
  guestbook: ['Somebody signed the guestbook', 'Nobody sees it until you approve it.'],
  feedback: ['New feedback', 'Somebody sent feedback.'],
  suggestion: ['A new suggestion', 'Somebody has a suggestion.'],
  contact: ['A new message', 'Reply to this email to answer it.'],
};

/**
 * To the owner. A contact message comes along whole, so that a reply is one press; everything
 * else stays in one place, where it can be deleted.
 * @param {{ kind: string, page?: string, from?: { name: string, email: string, text: string } }} about
 * @param {Settings} settings
 */
export function noticeEmail({ kind, page, from }, settings) {
  const [subject, line] = NOTICES[kind];
  return letter({
    subject,
    lines: [
      line,
      ...(page ? [`Page: ${page}`] : []),
      ...(from ? [`From: ${from.name}, ${from.email}`] : []),
    ],
    quote: from?.text,
    button: { label: 'Open the console', href: settings.consoleAddress },
    why: `Sent by ${settings.siteName} to its owner.`,
  });
}
