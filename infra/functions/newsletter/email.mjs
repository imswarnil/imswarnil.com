/**
 * The welcome email, in the look of the design system (https://design.imswarnil.com): its seven
 * greys, the reader's own typeface, one ink button, plain words. No pictures and nothing that
 * tells the sender the email was opened.
 *
 * Mail programs know neither tokens nor stylesheets, so the values are written out here, the
 * layout is a table and the styles sit on the elements. The block in <head> turns the colours
 * for a dark theme, in the programs that read it.
 */

const FONT =
  "-apple-system, system-ui, 'Segoe UI', Roboto, 'Helvetica Neue', 'Noto Sans', Arial, sans-serif";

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

/** @param {string} value */
export const escapeHtml = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/**
 * @param {{ site: string, link: string, settings: { authorName: string, siteName: string, contactAddress: string } }} input
 *   link: the address that takes this one reader off the list
 * @returns {{ subject: string, text: string, html: string, headers: Record<string, string> }}
 */
export function welcomeEmail({ site, link, settings }) {
  const subject = 'You are on the list';
  const opening = 'Thank you for asking to hear from me.';
  const lines = [
    'I am coming back to YouTube, and new videos are on the way. When one is out, or there is something new on the site, you get one email from me.',
    'There is nothing to confirm and nothing else to do.',
  ];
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
    `Open the site: ${site}/`,
    '',
    '---',
    why,
    `Stop these emails: ${link}`,
    `What happens to your address: ${site}/privacy/`,
    reply,
    '',
  ].join('\n');

  const e = escapeHtml;
  const paragraph = (/** @type {string} */ line) =>
    `<p class="ink2" style="margin:0 0 16px;font-size:17px;line-height:1.6;color:${LIGHT.ink2}">${e(line)}</p>`;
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
<div style="display:none;max-height:0;overflow:hidden">One email when a video is out or there is something new.</div>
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
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="tile" style="border-radius:999px;background-color:${LIGHT.ink}"><a class="tile" href="${e(site)}/" style="display:inline-block;padding:14px 22px;border-radius:999px;font-size:15px;font-weight:600;line-height:1;text-decoration:none;color:${LIGHT.bg}">Open the site</a></td>
</tr></table>
</td></tr>
<tr><td align="left" style="padding:40px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="line ink3" style="padding:20px 0 0;border-top:1px solid ${LIGHT.line};font-size:13px;line-height:1.6;color:${LIGHT.ink3}">
${e(why)}<br><br>
<a href="${e(link)}" style="color:${LIGHT.ink3}">Stop these emails</a> &nbsp; <a href="${e(site)}/privacy/" style="color:${LIGHT.ink3}">What happens to your address</a><br><br>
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
      'List-Unsubscribe': `<${link}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}
