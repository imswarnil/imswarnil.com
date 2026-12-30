/** Puts /nav/v1.js together: the bar's HTML, the design system's rules for it, and what it does. */
import type { Place } from './html.ts';

/**
 * The page's own tokens become the bar's. One rem is 16 pixels here whatever the page made of it:
 * some sites change the size of the root. In a media query a rem is never the page's.
 */
export const ownCss = (files: string[]) =>
  files
    .join('\n')
    .replace(/\/\*.*?\*\//gs, '')
    .replaceAll(':root', ':host')
    .split(/(@media[^{]*\{)/)
    .map((part) =>
      part.startsWith('@media')
        ? part
        : part.replace(/(?<![\w.])(\d*\.?\d+)rem\b/g, (_, n) => `${Number(n) * 16}px`),
    )
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * What a page's own rules would hand down to the bar, set back. "important" on a host element wins
 * over every rule of the page, and "contents" keeps the bar out of the page's layout.
 */
const ROOT = `:host { all: initial !important; display: contents !important; color-scheme: light dark !important; }
.root, .sw-bar { font: var(--sw-weight-body) var(--sw-size-body) / var(--sw-leading-body) var(--sw-font); color: var(--sw-ink); text-align: start; -webkit-font-smoothing: antialiased; }
.root[data-sw-theme] { background: none; }
@media print { .sw-bar { display: none; } }`;

export function barScript(input: {
  html: string;
  css: string[];
  embed: string;
  wire: string;
  places: Place[];
  projects: string[];
}): string {
  const values = {
    CSS_TEXT: ownCss([...input.css, ROOT]),
    HTML_TEXT: input.html,
    PLACES: input.places.map(({ name, path }) => ({ name, path })),
    PROJECTS: input.projects,
  };
  const constants = Object.entries(values)
    .map(([name, value]) => `const ${name} = ${JSON.stringify(value)};`)
    .join('\n');
  return `(() => {\n${constants}\n${input.wire.replace('export function', 'function')}\n${input.embed}\n})();\n`;
}
