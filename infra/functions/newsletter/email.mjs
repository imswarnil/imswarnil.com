/**
 * The look of every email: the colours and the escaping, in the look of the design system (https://design.imswarnil.com): its seven
 * greys, the reader's own typeface, one ink button, plain words. No pictures and nothing that
 * tells the sender the email was opened.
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

/** @param {string} value */
export const escapeHtml = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
