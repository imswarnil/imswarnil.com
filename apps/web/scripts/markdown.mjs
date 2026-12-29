/**
 * A plain Markdown copy of each content page ("pages" in site.json), made from the built page
 * itself, so the two can never say different things: /contact/ is also /contact.md.
 *
 * Read: the words inside <main>. Left out: the trail and contents (nav), drawings, scripts, and
 * forms, which a reader of Markdown cannot fill in; a line says where the form is.
 */
import fs from 'node:fs/promises';
import { DomUtils, parseDocument } from 'htmlparser2';
import site from '../site.json' with { type: 'json' };

const SKIP = new Set(['nav', 'script', 'style', 'svg', 'img', 'button', 'template', 'noscript']);
const BLOCKS = new Set([
  ...['main', 'article', 'section', 'header', 'footer', 'aside', 'div', 'form', 'fieldset'],
  ...['p', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'dl', 'li', 'blockquote', 'pre'],
]);

/** Parts of the design system that are one line each, whatever element they are. */
const ROWS = ['sw-row', 'sw-card', 'sw-timeline-row'];

const classes = (node) => (node.attribs?.class ?? '').split(/\s+/);
const has = (node, name) => classes(node).includes(name);
const tidy = (words) =>
  words
    .replace(/\s+/g, ' ')
    .replace(/\)\[/g, ') [')
    .replace(/ ([,.])/g, '$1')
    .trim();
const skipped = (node) =>
  SKIP.has(node.name) ||
  node.attribs?.hidden !== undefined ||
  node.attribs?.['aria-hidden'] === 'true' ||
  has(node, 'sw-sr');
const part = (node, name) =>
  DomUtils.findOne((child) => has(child, name), node.children ?? [], true);

/** Words in one line, with links and strong words kept. */
function inline(node, address) {
  if (node.type === 'text') return node.data;
  if (!node.children || skipped(node)) return '';
  const words = node.children.map((child) => inline(child, address)).join('');
  if (node.name === 'a' && node.attribs.href && tidy(words))
    return `[${tidy(words)}](${new URL(node.attribs.href, address).href})`;
  if ((node.name === 'b' || node.name === 'strong') && tidy(words)) return `**${tidy(words)}**`;
  if (node.name === 'code') return `\`${tidy(words)}\``;
  if (node.name === 'br') return ' ';
  // Two small parts of one line that only the layout keeps apart.
  return node.name === 'small' ? ` ${words} ` : words;
}

/** A row of the design system: a name (often a link) and the line under it. */
function row(node, address) {
  const line = (name) => {
    const found = part(node, name);
    return found ? tidy(inline(found, address)) : '';
  };
  const name = line('sw-row-name') || line('sw-card-name');
  const says = line('sw-row-line') || line('sw-card-line');
  const href = node.name === 'a' ? node.attribs.href : undefined;
  return `${href ? `[${name}](${new URL(href, address).href})` : name}${says ? `: ${says}` : ''}`;
}

function blocks(node, address, out) {
  if (node.type === 'text') {
    if (tidy(node.data)) out.push(tidy(node.data));
    return;
  }
  if (!node.children || skipped(node)) return;
  if (node.name === 'form') {
    out.push(`There is a form for this on the page: ${address}`);
    return;
  }
  if (has(node, 'sw-row') || has(node, 'sw-card')) {
    out.push(`- ${row(node, address)}`);
    return;
  }
  if (has(node, 'sw-timeline-row')) {
    const line = (name) => tidy(inline(part(node, name) ?? { type: 'text', data: '' }, address));
    out.push(
      `- ${line('sw-timeline-when')}: **${line('sw-timeline-name')}**, ${line('sw-timeline-at')}`,
    );
    return;
  }
  const heading = /^h([1-4])$/.exec(node.name)?.[1];
  if (heading) {
    out.push(`${'#'.repeat(Number(heading))} ${tidy(inline(node, address))}`);
    return;
  }
  if (node.name === 'dl') {
    for (const pair of DomUtils.getElementsByTagName('dt', node.children, true)) {
      const answer = DomUtils.getElementsByTagName('dd', pair.parent.children, true)[0];
      out.push(`- ${tidy(inline(pair, address))}: ${answer ? tidy(inline(answer, address)) : ''}`);
    }
    return;
  }
  const inside = DomUtils.findOne(
    (child) => BLOCKS.has(child.name) || ROWS.some((name) => has(child, name)),
    node.children,
    true,
  );
  if (inside) {
    for (const child of node.children) blocks(child, address, out);
    return;
  }
  const words = tidy(inline(node, address));
  if (words) out.push(node.name === 'li' ? `- ${words}` : words);
}

/** @param {string} html @param {{ path: string, title: string, modified: string }} page */
export function toMarkdown(html, page) {
  const address = new URL(page.path, site.origin).href;
  const main = DomUtils.getElementsByTagName('main', parseDocument(html).children, true)[0];
  if (!main) throw new Error(`${page.path}: no <main> to copy`);
  const out = [];
  blocks(main, address, out);
  // The title first, also where a line stands over it on the page.
  const title = out.findIndex((block) => block.startsWith('# '));
  if (title > 0) out.unshift(...out.splice(title, 1));
  let text = '';
  out.forEach((block, i) => {
    const joined = block.startsWith('- ') && out[i - 1]?.startsWith('- ');
    text += `${i === 0 ? '' : joined ? '\n' : '\n\n'}${block}`;
  });
  return `${text}\n\n---\n\nThis page: ${address}\nLast changed: ${page.modified}\n`;
}

export const copyName = (path) => (path === '/' ? 'index.md' : `${path.slice(1, -1)}.md`);

/** In a build: one file beside each page. */
export const markdownCopies = () => ({
  name: 'markdown-copies',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      for (const page of site.pages) {
        const html = await fs.readFile(new URL(`.${page.path}index.html`, dir), 'utf8');
        await fs.writeFile(new URL(copyName(page.path), dir), toMarkdown(html, page));
      }
    },
  },
});

/** On the dev server: the same copy, made when it is asked for. */
export const markdownDev = () => ({
  name: 'markdown-dev',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      const page = site.pages.find(({ path }) => request.url === `/${copyName(path)}`);
      if (!page) return next();
      try {
        const answer = await fetch(`http://${request.headers.host}${page.path}`);
        response.setHeader('content-type', 'text/markdown; charset=utf-8');
        return response.end(toMarkdown(await answer.text(), page));
      } catch (error) {
        return next(error);
      }
    });
  },
});
