/**
 * A picture made of a name, for what has no picture yet: heavy capitals that fill the frame, line by
 * line, as the design system's posters do (design.imswarnil.com/video/thumbnails/#a-poster). Ink on
 * the soft ground and nothing red: these stand in lists, and the red is there once in a view.
 */
import { esc } from './works.js';

const WIDE = 320;
const HIGH = 180;
const EDGE = 18;
/** How high a capital stands, and the room between two lines, against the size of the letters. */
const CAP = 0.72;
const GAP = 7;
/** How wide a heavy capital is, near enough: textLength puts the rest right in the reader's own typeface. */
const WIDTHS = /** @type {Record<string, number>} */ ({
  ...Object.fromEntries([...'EFLTJZS'].map((letter) => [letter, 0.62])),
  ...Object.fromEntries([...'MW'].map((letter) => [letter, 0.98])),
  ...Object.fromEntries([...'OQGCD'].map((letter) => [letter, 0.77])),
  I: 0.31,
  1: 0.5,
  ' ': 0.24,
});
/** @param {string} line */
const width = (line) => [...line].reduce((sum, letter) => sum + (WIDTHS[letter] ?? 0.7), 0);

/** Every way to set the words in one to four lines. @param {string[]} words @returns {string[][]} */
const ways = (words, left = 4) =>
  words.length === 0
    ? [[]]
    : left === 0
      ? []
      : words.flatMap((_, i) =>
          ways(words.slice(i + 1), left - 1).map((rest) => [
            words.slice(0, i + 1).join(' '),
            ...rest,
          ]),
        );

/** The name as a drawing, or '' when it is too long to be one. @param {string} name */
export function poster(name) {
  // "Trailblazer, a Jekyll theme" is called Trailblazer.
  const words = name
    .split(/[,:(]| - /)[0]
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length || words.length > 7) return '';
  const across = WIDE - 2 * EDGE;
  const down = HIGH - 2 * EDGE;
  const [best] = ways(words)
    .map((lines) => {
      const sizes = lines.map((line) => across / width(line));
      const gaps = GAP * (lines.length - 1);
      const high = sizes.reduce((sum, size) => sum + size * CAP, 0);
      const fit = Math.min(1, (down - gaps) / high);
      return { lines, sizes: sizes.map((size) => size * fit), fit, high: high * fit + gaps };
    })
    // The one that fills most of the frame.
    .sort((a, b) => b.fit * b.high - a.fit * a.high);
  let y = (HIGH - best.high) / 2;
  const texts = best.lines.map((line, i) => {
    y += best.sizes[i] * CAP;
    const text = `<text x="${EDGE}" y="${y.toFixed(1)}" font-size="${best.sizes[i].toFixed(1)}" textLength="${(across * best.fit).toFixed(1)}" lengthAdjust="spacingAndGlyphs">${esc(line)}</text>`;
    y += GAP;
    return text;
  });
  return `<svg class="site-poster" viewBox="0 0 ${WIDE} ${HIGH}" aria-hidden="true">${texts.join('')}</svg>`;
}
