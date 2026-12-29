/**
 * Every email of the journeys, in the look of newsletter/email.mjs: the design system's greys, one
 * ink button, plain words, no pictures and nothing that reports that it was opened. The words come
 * from the table (defaults.mjs has the first ones).
 */
import { DARK, LIGHT, escapeHtml as e } from '../newsletter/email.mjs';

const FONT =
  "-apple-system, system-ui, 'Segoe UI', Roboto, 'Helvetica Neue', 'Noto Sans', Arial, sans-serif";

/**
 * Where a button goes, or null when it is not a place an email may send people to.
 * @param {string} url @param {string} site @param {string} [video]
 */
export function destination(url, site, video) {
  const whole = url === '{video}' ? (video ?? '') : /^\/(?!\/)/.test(url) ? `${site}${url}` : url;
  if (whole.length > 1024 || !URL.canParse(whole)) return null;
  const { protocol, username, password, href } = new URL(whole);
  return protocol === 'https:' && username === '' && password === '' ? href : null;
}

/**
 * @param {{
 *   subject: string, opening: string, lines: string[],
 *   button: { text: string, url: string } | null,
 *   leave: string, site: string,
 *   settings: { authorName: string, siteName: string, contactAddress: string },
 * }} input  leave: the address that takes this one reader off the list
 * @returns {{ subject: string, text: string, html: string, headers: Record<string, string> }}
 */
export function journeyEmail({ subject, opening, lines, button, leave, site, settings }) {
  const why = `You get this because your address was typed into the form on ${settings.siteName}. If that was not you, stop the emails and your address is deleted.`;
  const reply = `Questions go to ${settings.contactAddress}.`;

  const text = [
    subject,
    '',
    opening,
    '',
    ...lines.flatMap((line) => [line, '']),
    settings.authorName,
    '',
    ...(button ? [`${button.text}: ${button.url}`, ''] : []),
    '---',
    why,
    `Stop these emails: ${leave}`,
    `What happens to your address: ${site}/privacy/`,
    reply,
    '',
  ].join('\n');

  const paragraph = (/** @type {string} */ line) =>
    `<p class="ink2" style="margin:0 0 16px;font-size:17px;line-height:1.6;color:${LIGHT.ink2}">${e(line)}</p>`;
  const buttonHtml = button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="tile" style="border-radius:999px;background-color:${LIGHT.ink}"><a class="tile" href="${e(button.url)}" style="display:inline-block;padding:14px 22px;border-radius:999px;font-size:15px;font-weight:600;line-height:1;text-decoration:none;color:${LIGHT.bg}">${e(button.text)}</a></td>
</tr></table>`
    : '';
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
<h1 class="ink" style="margin:0 0 16px;font-size:32px;line-height:1.15;letter-spacing:-0.02em;font-weight:700;color:${LIGHT.ink}">${e(subject)}</h1>
<p class="ink" style="margin:0 0 16px;font-size:17px;line-height:1.6;color:${LIGHT.ink}">${e(opening)}</p>
${lines.map(paragraph).join('\n')}
<p class="ink" style="margin:0 0 32px;font-size:17px;line-height:1.6;color:${LIGHT.ink}">${e(settings.authorName)}</p>
${buttonHtml}
</td></tr>
<tr><td align="left" style="padding:40px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="line ink3" style="padding:20px 0 0;border-top:1px solid ${LIGHT.line};font-size:13px;line-height:1.6;color:${LIGHT.ink3}">
${e(why)}<br><br>
<a href="${e(leave)}" style="color:${LIGHT.ink3}">Stop these emails</a> &nbsp; <a href="${e(site)}/privacy/" style="color:${LIGHT.ink3}">What happens to your address</a><br><br>
${e(reply)}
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
    headers: {
      'List-Unsubscribe': `<${leave}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}
