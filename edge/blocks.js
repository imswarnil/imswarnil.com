/**
 * What a text is made of. A text is a list of blocks: plain data, never a page. This file says which
 * blocks there are, lets only those through (`tidy`), reads Markdown into them, and draws them.
 *
 * The same file is in two places: the console (site/, used by its page and by its API) and the site
 * (edge/). Change it here, then `npm run blocks:share`. It needs no browser and no other file.
 *
 * Safety. Whatever comes in, `drawn` gives markup made from scratch: every tag and attribute is on a
 * list below, every letter is escaped, every address is looked at. Nothing is passed on as it came.
 */

/**
 * @typedef {{ type: string, look?: Look, [key: string]: any }} Block
 * @typedef {{ space?: string, width?: string, align?: string }} Look
 * @typedef {{ icon?: (name: string, size?: string) => string, markdown?: (text: string) => string,
 *   picture?: (address: string) => boolean, still?: (youtube: string) => string,
 *   advert?: (unit: string) => string, letter?: (words: { title: string, line: string }) => string,
 *   route?: typeof import('./route.js').routeOf, inline?: boolean }} How
 *   `inline`: for a page without our styles, like a letter or the blog: the layout is on the tags
 *   `advert`, `letter`, `route`: what only the page knows. Without them there is no advert, a link to the
 *   newsletter in place of the form, and the places of a map as a list.
 * @typedef {{ text?: string, open?: string, close?: string, attrs?: [string, string][], alone?: boolean }} Token
 */

// ---- letters and addresses -----------------------------------------------------------------------

/** @param {unknown} text */
export const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** @type {Record<string, string>} */
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
/** @param {string} text */
const decoded = (text) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (all, ten, hex, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const code = ten ? Number(ten) : Number.parseInt(hex, 16);
    return code > 31 && code < 0x110000 && !(code >= 0xd800 && code < 0xe000)
      ? String.fromCodePoint(code)
      : ' ';
  });
/** An address somebody may be sent to, or ''. @param {unknown} value */
export const linkTo = (value) => {
  const text = String(value ?? '').trim();
  // eslint-disable-next-line no-control-regex
  if (text.length > 2000 || /[\u0000-\u0020\u007f\\]/.test(text)) return '';
  return /^(https?:\/\/[^/]|mailto:[^/]|tel:[+\d]|\/(?!\/)|#)/i.test(text) ? text : '';
};
/** An address of a picture or a file, or ''. @param {unknown} value */
export const fileAt = (value) => {
  const text = linkTo(value);
  return /^https:\/\//i.test(text) ? text : '';
};

// ---- HTML, cleaned -------------------------------------------------------------------------------

const INLINE = ['strong', 'em', 's', 'code', 'mark', 'sub', 'sup', 'u', 'a', 'br'];
const WHOLE = [
  ...INLINE,
  ...'p h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote cite figure figcaption img picture'.split(' '),
  ...'table caption thead tbody tfoot tr th td div span section article aside header footer'.split(
    ' ',
  ),
  ...'hr pre small kbd abbr time del ins details summary video audio source'.split(' '),
];
/** The same thing by another name. @type {Record<string, string>} */
const SAME = { b: 'strong', i: 'em', strike: 's', del: 's', h1: 'h2' };
const ALONE = new Set(['br', 'hr', 'img', 'source']);
/** These go with everything in them. */
const DROPPED =
  /^(script|style|iframe|object|embed|svg|math|template|noscript|noembed|noframes|textarea|title|xmp|select|form|head|frameset|plaintext)$/;
/** @type {Record<string, string[]>} */
const ATTRS = {
  '*': ['class', 'title', 'lang', 'dir'],
  a: ['href'],
  img: ['src', 'alt', 'width', 'height'],
  video: ['src', 'poster', 'controls', 'width', 'height', 'loop', 'muted', 'playsinline'],
  audio: ['src', 'controls'],
  source: ['src', 'type'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan', 'scope'],
  ol: ['start'],
  details: ['open'],
  time: ['datetime'],
};
const SWITCHES = ['controls', 'open', 'loop', 'muted', 'playsinline'];

/** @param {string} name @param {string} value @returns {string | null} */
function attribute(name, value) {
  if (SWITCHES.includes(name)) return '';
  if (name === 'href') return linkTo(value) || null;
  if (name === 'src' || name === 'poster') return fileAt(value) || null;
  if (name === 'class') return /^[\w -]{1,200}$/.test(value) ? value : null;
  if (['width', 'height', 'colspan', 'rowspan', 'start'].includes(name))
    return /^\d{1,4}$/.test(value) ? value : null;
  if (name === 'dir') return /^(ltr|rtl|auto)$/.test(value) ? value : null;
  return value.slice(0, 500);
}

/**
 * HTML as a list of what is in it, with everything that is not on the lists left out. The tags of
 * the answer always close in the right order.
 * @param {unknown} html @param {{ whole?: boolean, picture?: (address: string) => boolean }} [how]
 * @returns {{ tokens: Token[], lost: boolean }}  lost: something was left out
 */
export function readHtml(html, { whole = false, picture } = {}) {
  const text = String(html ?? '');
  const allowed = new Set(whole ? WHOLE : INLINE);
  /** @type {Token[]} */
  const tokens = [];
  /** @type {string[]} */
  const open = [];
  let lost = false;
  let at = 0;
  /** @param {string} words */
  const say = (words) => {
    const last = tokens.at(-1);
    if (last?.text !== undefined) last.text += words;
    else if (words) tokens.push({ text: words });
  };
  while (at < text.length) {
    const next = text.indexOf('<', at);
    if (next < 0) {
      say(decoded(text.slice(at)));
      break;
    }
    say(decoded(text.slice(at, next)));
    const rest = text.slice(next, next + 20_000);
    if (rest.startsWith('<!--')) {
      const end = text.indexOf('-->', next + 4);
      lost = true;
      at = end < 0 ? text.length : end + 3;
      continue;
    }
    const tag =
      /^<(\/?)([a-z][a-z0-9-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?|\s*\/(?!>))*)\s*(\/?)>/i.exec(
        rest,
      );
    if (!tag) {
      // "a < b" is words. A tag that is broken goes up to its end.
      if (/^<[a-z/!?]/i.test(rest)) {
        const end = text.indexOf('>', next);
        lost = true;
        at = end < 0 ? text.length : end + 1;
      } else {
        say('<');
        at = next + 1;
      }
      continue;
    }
    at = next + tag[0].length;
    const asked = tag[2].toLowerCase();
    if (DROPPED.test(asked)) {
      lost = true;
      if (!tag[1] && !tag[4]) {
        const end = new RegExp(`</${asked}[^>]*>`, 'i').exec(text.slice(at));
        at = end ? at + end.index + end[0].length : text.length;
      }
      continue;
    }
    const name = SAME[asked] ?? asked;
    if (!allowed.has(name)) {
      lost = true;
      // The words of two paragraphs do not run into each other.
      if (/^(p|div|li|h\d|tr|blockquote)$/.test(name) && tag[1]) tokens.push({ open: 'br' });
      continue;
    }
    if (tag[1]) {
      const from = open.lastIndexOf(name);
      if (from < 0) continue;
      while (open.length > from) tokens.push({ close: open.pop() });
      continue;
    }
    if (open.length > 60) {
      lost = true;
      continue;
    }
    /** @type {[string, string][]} */
    const attrs = [];
    for (const [, key, , two, one, bare] of (tag[3] ?? '').matchAll(
      /([^\s"'<>/=]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g,
    )) {
      const attr = key.toLowerCase();
      const given = decoded(two ?? one ?? bare ?? '');
      const known =
        (whole && ATTRS['*'].includes(attr)) || (ATTRS[name] ?? []).includes(attr)
          ? attribute(attr, given)
          : null;
      if (known && (attr === 'src' || attr === 'poster') && picture && !picture(known)) {
        lost = true;
        continue;
      }
      if (known === null) lost = true;
      else if (!attrs.some(([had]) => had === attr)) attrs.push([attr, known]);
    }
    // A link that leads nowhere we like is its words.
    if (name === 'a' && !attrs.some(([key]) => key === 'href')) {
      lost = true;
      continue;
    }
    if ((name === 'img' || name === 'source') && !attrs.some(([key]) => key === 'src')) {
      lost = true;
      continue;
    }
    // A link in a link ends the first one.
    if (name === 'a' && open.includes('a'))
      while (open.includes('a')) tokens.push({ close: open.pop() });
    if (ALONE.has(name)) tokens.push({ open: name, attrs, alone: true });
    else {
      open.push(name);
      tokens.push({ open: name, attrs });
    }
  }
  while (open.length) tokens.push({ close: open.pop() });
  return { tokens, lost };
}
/** @param {Token[]} tokens */
export const writeHtml = (tokens) =>
  tokens
    .map(({ text, open, close, attrs = [] }) =>
      text !== undefined
        ? text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c)
        : close
          ? `</${close}>`
          : `<${open}${attrs.map(([name, value]) => (SWITCHES.includes(name) ? ` ${name}` : ` ${name}="${value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)}"`)).join('')}>`,
    )
    .join('');
/** Words in one line of a page: bold, links and the like, and nothing else. @param {unknown} html */
export const inline = (html) =>
  writeHtml(readHtml(html).tokens)
    .replace(/<(strong|em|s|code|mark|sub|sup|u)><\/\1>/g, '')
    .replace(/^(\s|<br>)+|(\s|<br>)+$/g, '');
/** A whole piece of a page. @param {unknown} html @param {(address: string) => boolean} [picture] */
export const wholeHtml = (html, picture) =>
  writeHtml(readHtml(html, { whole: true, picture }).tokens);
/** The words alone. @param {unknown} html */
export const wordsOf = (html) =>
  readHtml(html, { whole: true })
    .tokens.map(({ text, open }) => text ?? (open === 'br' ? '\n' : ''))
    .join('');

// ---- the blocks ----------------------------------------------------------------------------------

export const TONES = ['', 'idea', 'done', 'alert'];
export const GROUNDS = ['', 'soft', 'ink', 'line'];
export const SPACES = ['', 'none', 'small', 'large'];
export const WIDTHS = ['', 'narrow', 'wide', 'full'];
export const ALIGNS = ['', 'center', 'end'];
/** The three kinds of advert: in the middle of a text, a box of its own, one that looks like a list. */
export const UNITS = ['article', 'display', 'feed'];
/** What the console has that a text can show a card of, and where it stands on the site. @type {Record<string, [string, string, string]>} */
export const WORKS = {
  course: ['courses', 'Course', 'cap'],
  project: ['projects', 'Project', 'box'],
  video: ['videos', 'Video', 'play'],
  trip: ['travel', 'Trip', 'plane'],
};
/** Boxes for a layout. They are no longer offered; a text that has them keeps them (see `plainly`). */
export const LAYOUT = ['section', 'columns', 'grid'];
const HOME = 'https://imswarnil.com';
const THUMB = /^\/thumb\/([\w-]{11})\.jpg$/;
const MOST_BLOCKS = 1500;

/** @param {unknown} value @param {string[]} options */
const oneOf = (value, options) =>
  options.includes(String(value ?? '')) ? String(value ?? '') : options[0];
/** @param {unknown} value @param {number} most */
const flat = (value, most) =>
  String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, most);
/** @param {unknown} value @param {number} most */
const long = (value, most) =>
  String(value ?? '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .slice(0, most);
/** @param {unknown} value @returns {any[]} */
const all = (value) => (Array.isArray(value) ? value : []);
/** @param {unknown} value @param {number} least @param {number} most @param {number} usual */
const whole = (value, least, most, usual) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= least && n <= most ? n : usual;
};

/** How wide each column is, in twelfths: together always twelve. @param {unknown} value @param {number} count */
export const sharesOf = (value, count) => {
  const asked = all(value).map((one) => whole(one, 2, 10, 0));
  const even = Array.from({ length: count }, () => 12 / count);
  return asked.length === count && asked.every(Boolean) && asked.reduce((a, b) => a + b, 0) === 12
    ? asked
    : even;
};

/** Where a video starts, in seconds. @param {unknown} start */
const startOf = (start) =>
  whole(start, 1, 86_400, 0) ? { start: whole(start, 1, 86_400, 0) } : {};
/** Short lines, none of them empty. @param {unknown} list @returns {string[]} */
const points = (list) =>
  all(list)
    .map((one) => flat(one, 300))
    .filter(Boolean)
    .slice(0, 12);
/** A place on the globe, to about ten metres; null when nobody said. @param {unknown} value @param {number} most */
const degrees = (value, most) => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= most ? Math.round(n * 1e4) / 1e4 : null;
};

/**
 * What each kind has. One that is not in this list does not exist.
 * @type {Record<string, (one: any, kids: (list: unknown) => Block[]) => Record<string, any> | null>}
 */
const KINDS = {
  text: ({ html }) => ({ html: inline(html) }),
  heading: ({ html, level }) => ({ level: whole(level, 2, 4, 2), html: inline(html) }),
  list: ({ items, ordered, start }) => {
    let before = -1;
    return {
      ordered: ordered === true,
      ...(ordered === true &&
        whole(start, 0, 999_999, 1) !== 1 && { start: whole(start, 0, 999_999, 1) }),
      items: all(items)
        .slice(0, 500)
        .map((item) => {
          before = Math.min(whole(item?.depth, 0, 4, 0), before + 1);
          return { html: inline(item?.html), depth: before };
        }),
    };
  },
  quote: ({ html, by, role, href }) => ({
    html: inline(html),
    by: flat(by, 200),
    ...(flat(role, 200) && { role: flat(role, 200) }),
    ...(linkTo(href) && { href: linkTo(href) }),
  }),
  callout: ({ html, tone }) => ({ tone: oneOf(tone, TONES), html: inline(html) }),
  code: ({ text, language, file }) => ({
    language: /^[\w+#.-]{1,20}$/.test(String(language ?? '')) ? String(language) : '',
    ...(flat(file, 120) && { file: flat(file, 120) }),
    text: long(text, 100_000),
  }),
  image: ({ src, alt, caption, href }) => ({
    src: fileAt(src),
    alt: flat(alt, 300),
    caption: inline(caption),
    ...(linkTo(href) && { href: linkTo(href) }),
  }),
  gallery: ({ images, across }) => ({
    across: whole(across, 2, 4, 3),
    images: all(images)
      .slice(0, 60)
      .map((one) => ({ src: fileAt(one?.src), alt: flat(one?.alt, 300) }))
      .filter(({ src }) => src),
  }),
  video: ({ src, caption, poster, start }) => ({
    src: fileAt(src),
    caption: inline(caption),
    ...(fileAt(poster) && { poster: fileAt(poster) }),
    ...startOf(start),
  }),
  audio: ({ src, name }) => ({ src: fileAt(src), name: flat(name, 200) }),
  file: ({ src, name, line }) => ({
    src: fileAt(src),
    name: flat(name, 200),
    line: flat(line, 300),
  }),
  youtube: ({ id, caption, start }) => ({
    id: /^[\w-]{11}$/.test(String(id ?? '')) ? String(id) : '',
    caption: inline(caption),
    ...startOf(start),
  }),
  button: ({ words, href, ink }) => ({
    words: flat(words, 100),
    href: linkTo(href),
    ink: ink !== false,
  }),
  toggle: ({ title, kids }, inside) => ({ title: inline(title), kids: inside(kids) }),
  divider: () => ({}),
  table: ({ rows, head }) => {
    const wide = Math.min(12, Math.max(1, ...all(rows).map((row) => all(row).length)));
    return {
      head: head !== false,
      rows: all(rows)
        .slice(0, 300)
        .map((row) => Array.from({ length: wide }, (_, i) => inline(all(row)[i]))),
    };
  },
  facts: ({ items, title }) => ({
    ...(flat(title, 200) && { title: flat(title, 200) }),
    items: all(items)
      .slice(0, 60)
      .map((one) => ({ name: flat(one?.name, 200), html: inline(one?.html) })),
  }),
  /** Two or three things side by side: what speaks for each, and what against it. */
  compare: ({ items }) => ({
    items: all(items)
      .slice(0, 3)
      .map((one) => ({
        name: flat(one?.name, 200),
        line: flat(one?.line, 300),
        good: points(one?.good),
        bad: points(one?.bad),
      })),
  }),
  timeline: ({ items }) => ({
    items: all(items)
      .slice(0, 60)
      .map((one) => ({
        when: flat(one?.when, 60),
        name: flat(one?.name, 200),
        html: inline(one?.html),
      })),
  }),
  steps: ({ items }) => ({
    items: all(items)
      .slice(0, 60)
      .map((one) => ({ name: flat(one?.name, 200), html: inline(one?.html) })),
  }),
  faq: ({ items }) => ({
    items: all(items)
      .slice(0, 60)
      .map((one) => ({ name: flat(one?.name, 300), html: inline(one?.html) })),
  }),
  card: ({ title, line, href, image, alt, price, words }) => ({
    title: flat(title, 200),
    line: flat(line, 400),
    href: linkTo(href),
    image: fileAt(image),
    alt: flat(alt, 300),
    price: flat(price, 40),
    words: flat(words, 60),
  }),
  /**
   * A card of something the console has: a course, a project, a video, a trip. `id` says which. The rest is
   * what it was called when the text was saved; whoever serves the text puts in what is there now
   * (api/cards.mjs).
   */
  work: ({ kind, id, title, line, slug, image, alt, says }) =>
    Object.hasOwn(WORKS, String(kind))
      ? {
          kind: String(kind),
          id: /^[a-z0-9]{24}$/.test(String(id ?? '')) ? String(id) : '',
          title: flat(title, 200),
          line: flat(line, 400),
          slug: /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(slug ?? '')) ? flat(slug, 120) : '',
          // Without a picture of its own a video has YouTube's, which the site hands on.
          image: THUMB.test(String(image)) ? String(image) : fileAt(image),
          alt: flat(alt, 300),
          says: flat(says, 100),
        }
      : null,
  letter: ({ title, line }) => ({ title: flat(title, 200), line: flat(line, 400) }),
  map: ({ places, caption, way }) => ({
    caption: inline(caption),
    ...(way === true && { way: true }),
    places: all(places)
      .slice(0, 40)
      .map((one) => ({
        name: flat(one?.name, 100),
        line: flat(one?.line, 300),
        lat: degrees(one?.lat, 90),
        lng: degrees(one?.lng, 180),
      })),
  }),
  /** Only a place for one. Whether there is an advert is for the page to say. */
  advert: ({ unit }) => ({ unit: oneOf(unit, UNITS) }),
  section: ({ ground, kids }, inside) => ({ ground: oneOf(ground, GROUNDS), kids: inside(kids) }),
  columns: ({ shares, columns }, inside) => {
    const kids = all(columns).slice(0, 4).map(inside);
    while (kids.length < 2) kids.push([]);
    return { shares: sharesOf(shares, kids.length), columns: kids };
  },
  grid: ({ across, cells }, inside) => ({
    across: whole(across, 2, 4, 3),
    cells: all(cells).slice(0, 24).map(inside),
  }),
  html: ({ html }) => ({ html: wholeHtml(String(html ?? '').slice(0, 100_000)) }),
  /** Markdown the console does not know as blocks. Kept letter by letter, and drawn as it always was. */
  markdown: ({ text }) => ({ text: long(text, 300_000) }),
  /** Only on the blog: a piece only Ghost's editor can change. The piece itself never leaves Ghost. */
  kept: ({ at, name }) => ({ at: whole(at, 0, 100_000, 0), name: flat(name, 60) }),
};
export const TYPES = Object.keys(KINDS);

/** @param {any} look @returns {Look | undefined} */
const lookOf = (look) => {
  const made = {
    space: oneOf(look?.space, SPACES),
    width: oneOf(look?.width, WIDTHS),
    align: oneOf(look?.align, ALIGNS),
  };
  const said = Object.entries(made).filter(([, value]) => value);
  return said.length ? Object.fromEntries(said) : undefined;
};
/**
 * Only what is known, in the one form it has here. Anything else is left out; `onLost` hears of it.
 * @param {unknown} given @param {(what: string) => void} [onLost] @returns {Block[]}
 */
export function tidy(given, onLost = () => {}) {
  let left = MOST_BLOCKS;
  /** @param {unknown} list @param {number} depth @returns {Block[]} */
  const walk = (list, depth) =>
    all(list).flatMap((one) => {
      const type = String(one?.type ?? '');
      if (!Object.hasOwn(KINDS, type) || depth > 4 || left < 1) {
        onLost(type);
        return [];
      }
      left -= 1;
      const made = KINDS[type](one, (kids) => walk(kids, depth + 1));
      const look = lookOf(one.look);
      return made
        ? [
            {
              type,
              ...made,
              ...(look && { look }),
              // Which piece of the text in Ghost it came from (api/lexical.mjs).
              ...(depth === 0 &&
                Number.isInteger(one.at) &&
                one.at >= 0 &&
                type !== 'kept' && { at: one.at }),
            },
          ]
        : [];
    });
  return walk(given, 0);
}
/** Every block and what is in it. @param {Block[]} blocks @returns {Block[]} */
export const every = (blocks) =>
  blocks.flatMap((one) => [
    one,
    ...every([...(one.kids ?? []), ...(one.columns ?? []).flat(), ...(one.cells ?? []).flat()]),
  ]);

/**
 * The words out of a box for a layout: a section, columns and a grid become what was in them, one under the
 * other. Everything else stays as it is.
 * @param {Block} block @returns {Block[]}
 */
export const plainly = (block) =>
  LAYOUT.includes(block.type)
    ? [...(block.kids ?? []), ...(block.columns ?? []).flat(), ...(block.cells ?? []).flat()]
        .flatMap(plainly)
        .filter((one) => one.type !== 'text' || one.html)
    : [block];
/** The questions a text answers, for the data a search engine reads. @param {unknown} blocks */
export const asksIn = (blocks) =>
  every(tidy(blocks))
    .filter(({ type }) => type === 'faq')
    .flatMap(({ items }) => items)
    .map(({ name, html }) => ({ question: String(name), answer: wordsOf(html).trim() }))
    .filter(({ question, answer }) => question && answer);

// ---- drawing -------------------------------------------------------------------------------------

/** @type {Record<string, string>} */
const SPACE = { none: '0', small: '.75rem', large: '4rem' };
const TONE_ICON = /** @type {Record<string, string>} */ ({
  '': 'info',
  idea: 'star',
  done: 'check',
  alert: 'alert',
});
/** The classes, and for a page without our styles what they come to. @param {Block} block @param {How} how @param {string} name @param {string} [style] */
const face = ({ look = {} }, how, name, style = '') => {
  const classes = [
    name,
    look.space && `b-space-${look.space}`,
    look.width && `b-${look.width}`,
    look.align && `b-${look.align}`,
  ].filter(Boolean);
  const styles = how.inline
    ? [
        style,
        look.space && `margin-block:${SPACE[look.space]}`,
        look.align && `text-align:${look.align}`,
        look.width === 'narrow' && 'max-width:30rem;margin-inline:auto',
      ]
        .filter(Boolean)
        .join(';')
    : '';
  return `${classes.length ? ` class="${classes.join(' ')}"` : ''}${styles && ` style="${styles}"`}`;
};
/** @param {Block} block @param {How} how @param {string} inside @param {string} name */
const figure = (block, how, inside, name) =>
  `<figure${face(block, how, name)}>${inside}${block.caption ? `<figcaption>${inline(block.caption)}</figcaption>` : ''}</figure>`;

/** @param {{ html: string, depth: number }[]} items @param {string} tag @param {string} start */
const listed = (items, tag, start) => {
  let html = '';
  let depth = -1;
  for (const item of items) {
    if (item.depth > depth) {
      html += `<${tag}${depth < 0 ? start : ''}><li>`;
      depth = item.depth;
    } else {
      while (depth > item.depth) {
        html += `</li></${tag}>`;
        depth -= 1;
      }
      html += '</li><li>';
    }
    html += inline(item.html);
  }
  while (depth >= 0) {
    html += `</li></${tag}>`;
    depth -= 1;
  }
  return html;
};

const EDGE = 'padding:1rem 1.25rem;border:1px solid rgb(127 127 127/.3);border-radius:.875rem';
const LETTER = ['The letter', 'One email when something new is out. Nothing in between.'];

/**
 * The places on the piece of the world they are in, and under it the list of them. Everything the drawing
 * shows the list says, so the drawing is hidden from a screen reader.
 * @param {Block} block @param {How} how @param {(name: string, style?: string) => string} box
 */
function drawMap(block, how, box) {
  const places = block.places.filter((/** @type {any} */ one) => one.name);
  if (!places.length) return '';
  const found = how.route?.(places, { least: 90 });
  // Colours are attributes where our styles are not.
  const as = (/** @type {string} */ name, /** @type {string} */ bare) =>
    how.inline ? bare : ` class="b-map-${name}"`;
  const drawing = found
    ? `<svg viewBox="${found.box.join(' ')}" aria-hidden="true"${how.inline ? ' style="display:block;width:100%;height:auto"' : ''}><path${as('land', ' fill="rgb(127 127 127/.25)" stroke="rgb(127 127 127/.6)"')} stroke-width="${found.dot / 4}" d="${found.land.map(({ path }) => path).join('')}"/>${
        block.way
          ? `<path${as('way', ' fill="none" stroke="currentColor"')} stroke-width="${found.dot / 2}" d="${found.line}"/>`
          : ''
      }${found.points
        .map(
          ({ name, at, x, y, label }) =>
            `<g${as('spot', '')} data-spot="${at}"><circle cx="${x}" cy="${y}" r="${found.dot}"${how.inline ? ' fill="currentColor"' : ''}/>${label ? `<text x="${label.x}" y="${label.y}" text-anchor="${label.side}" font-size="${found.size}"${how.inline ? ' fill="currentColor"' : ''}>${esc(name)}</text>` : ''}</g>`,
        )
        .join('')}</svg>`
    : '';
  const tag = how.inline ? 'div' : 'isw-map';
  return `<figure${box('b-map')}><${tag}>${drawing}<ol${how.inline ? '' : ' class="b-map-list"'}>${places.map((/** @type {any} */ one, /** @type {number} */ i) => `<li data-stop="${i}"><b>${esc(one.name)}</b>${one.line ? ` <span>${esc(one.line)}</span>` : ''}</li>`).join('')}</ol></${tag}>${block.caption ? `<figcaption>${inline(block.caption)}</figcaption>` : ''}</figure>`;
}

/**
 * One block as markup. `block` has been through `tidy`.
 * @param {Block} block @param {How} how @returns {string}
 */
function draw(block, how) {
  const sign = (/** @type {string} */ name, size = '') => how.icon?.(name, size) ?? '';
  const may = (/** @type {string} */ address) =>
    address && (!how.picture || how.picture(address)) ? address : '';
  const inside = (/** @type {Block[]} */ kids) => kids.map((kid) => draw(kid, how)).join('');
  const box = (/** @type {string} */ name, style = '') => face(block, how, name, style);
  switch (block.type) {
    case 'text':
      return block.html ? `<p${box('')}>${inline(block.html)}</p>` : '';
    case 'heading':
      return block.html ? `<h${block.level}${box('')}>${inline(block.html)}</h${block.level}>` : '';
    case 'list': {
      if (!block.items.length) return '';
      const tag = block.ordered ? 'ol' : 'ul';
      const list = listed(block.items, tag, block.start ? ` start="${block.start}"` : '');
      return block.look ? `<div${box('')}>${list}</div>` : list;
    }
    case 'quote':
      return `<blockquote${box('')}><p>${inline(block.html)}</p>${
        block.by
          ? `<cite>${block.href ? `<a href="${esc(block.href)}">${esc(block.by)}</a>` : esc(block.by)}${block.role ? `, ${esc(block.role)}` : ''}</cite>`
          : ''
      }</blockquote>`;
    case 'callout':
      return `<div${box(`sw-note sw-note-soft b-note${block.tone ? ` b-note-${block.tone}` : ''}`, 'padding:1rem 1.25rem;border-radius:.875rem;background:rgb(127 127 127/.12)')}>${sign(TONE_ICON[block.tone])}<div><p>${inline(block.html)}</p></div></div>`;
    case 'code':
      // On our site it is an element of its own: its script puts the button to copy in the bar.
      return `<${how.inline ? 'div' : 'isw-code'}${box('sw-code sw-code-plain b-code')}>${
        how.inline
          ? !block.file
            ? ''
            : `<p style="margin:0;padding:.5rem 0"><b>${esc(block.file)}</b></p>`
          : `<div class="b-code-bar"><span>${esc(block.file || block.language || 'Code')}</span></div>`
      }<pre tabindex="0"><code${block.language ? ` class="language-${esc(block.language)}"` : ''}>${esc(block.text)}</code></pre></${how.inline ? 'div' : 'isw-code'}>`;
    case 'image': {
      if (!may(block.src)) return block.alt ? `<p>${esc(block.alt)}</p>` : '';
      const image = `<img src="${esc(block.src)}" alt="${esc(block.alt)}" loading="lazy" decoding="async">`;
      return figure(
        block,
        how,
        block.href ? `<a href="${esc(block.href)}">${image}</a>` : image,
        'b-image',
      );
    }
    case 'gallery': {
      const images = block.images.filter((/** @type {any} */ one) => may(one.src));
      return images.length
        ? `<div${box(`b-gallery b-across-${block.across}`, `display:grid;grid-template-columns:repeat(${block.across},minmax(0,1fr));gap:.5rem`)}>${images.map((/** @type {any} */ one) => `<img src="${esc(one.src)}" alt="${esc(one.alt)}" loading="lazy" decoding="async">`).join('')}</div>`
        : '';
    }
    case 'video':
      return may(block.src)
        ? figure(
            block,
            how,
            `<video src="${esc(block.src)}${block.start ? `#t=${block.start}` : ''}"${may(block.poster) ? ` poster="${esc(block.poster)}"` : ''} controls preload="metadata" playsinline></video>`,
            'b-video',
          )
        : '';
    case 'audio':
      return may(block.src)
        ? `<figure${box('b-audio')}>${block.name ? `<figcaption>${sign('audio')}${esc(block.name)}</figcaption>` : ''}<audio src="${esc(block.src)}" controls preload="none"></audio></figure>`
        : '';
    case 'file':
      return may(block.src)
        ? `<p${box('b-file')}><a class="b-file-link" href="${esc(block.src)}">${sign('download')}<span><b>${esc(block.name || 'The file')}</b>${block.line ? `<small>${esc(block.line)}</small>` : ''}</span></a></p>`
        : '';
    case 'youtube': {
      if (!block.id) return '';
      const watch = `https://www.youtube.com/watch?v=${block.id}${block.start ? `&#38;t=${block.start}s` : ''}`;
      const player = how.still
        ? `<div class="sw-player"><img src="${esc(how.still(block.id))}" alt="" width="1280" height="720" loading="lazy" decoding="async"><a class="sw-player-play" href="${watch}" data-youtube="${block.id}"${block.start ? ` data-from="${block.start}"` : ''} data-title="${esc(wordsOf(block.caption) || 'Video')}" aria-label="Play: ${esc(wordsOf(block.caption) || 'the video')}">${sign('start')}</a></div>`
        : `<iframe width="200" height="113" src="https://www.youtube-nocookie.com/embed/${block.id}${block.start ? `?start=${block.start}` : ''}" title="${esc(wordsOf(block.caption) || 'Video')}" allow="fullscreen; picture-in-picture" loading="lazy" style="width:100%;height:auto;aspect-ratio:16/9;border:0"></iframe>`;
      return figure(block, how, player, 'b-youtube');
    }
    case 'button':
      return block.href && block.words
        ? `<p${box('sw-btns b-btns')}><a class="sw-btn${block.ink ? ' sw-btn-main' : ''}" href="${esc(block.href)}">${esc(block.words)}</a></p>`
        : '';
    case 'toggle':
      return `<details${box('sw-fold b-fold')}><summary>${inline(block.title)}${sign('down')}</summary><div>${inside(block.kids)}</div></details>`;
    case 'divider':
      return block.look ? `<hr${box('')}>` : '<hr>';
    case 'table': {
      const [first, ...rest] = block.head ? block.rows : [null, ...block.rows];
      const row = (/** @type {string} */ tag, /** @type {string[]} */ cells) =>
        `<tr>${cells.map((cell) => `<${tag}${tag === 'th' ? ' scope="col"' : ''}>${inline(cell)}</${tag}>`).join('')}</tr>`;
      return `<div${box('sw-table')}><table>${first ? `<thead>${row('th', first)}</thead>` : ''}<tbody>${rest.map((/** @type {string[]} */ one) => row('td', one)).join('')}</tbody></table></div>`;
    }
    case 'facts': {
      const list = `<dl${block.title ? ' class="b-facts"' : box('b-facts')}>${block.items.map((/** @type {any} */ one) => `<div${how.inline ? ' style="display:flex;justify-content:space-between;gap:1rem"' : ''}><dt>${esc(one.name)}</dt><dd>${inline(one.html)}</dd></div>`).join('')}</dl>`;
      return block.title
        ? `<div${box('b-facts-box')}><p class="b-facts-title"><b>${esc(block.title)}</b></p>${list}</div>`
        : list;
    }
    case 'steps':
      return `<ol${box('b-steps')}>${block.items.map((/** @type {any} */ one) => `<li>${one.name ? `<b>${esc(one.name)}</b>` : ''}${one.html ? `<p>${inline(one.html)}</p>` : ''}</li>`).join('')}</ol>`;
    case 'faq': {
      // On the blog nothing else can tell a search engine, so the tags do. Our own pages have it in their
      // data (`asksIn`), once for the whole text.
      const [page, ask, name, answer, text] = how.inline
        ? [
            ' itemscope itemtype="https://schema.org/FAQPage"',
            ' itemprop="mainEntity" itemscope itemtype="https://schema.org/Question"',
            ' itemprop="name"',
            ' itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer"',
            ' itemprop="text"',
          ]
        : ['', '', '', '', ''];
      return `<div${box('b-faq')}${page}>${block.items.map((/** @type {any} */ one) => `<details class="sw-fold b-fold"${ask}><summary${name}>${esc(one.name)}${sign('down')}</summary><div${answer}><p${text}>${inline(one.html)}</p></div></details>`).join('')}</div>`;
    }
    case 'compare': {
      const items = block.items.filter(
        (/** @type {any} */ one) => one.name || one.good.length || one.bad.length,
      );
      const list = (/** @type {string} */ words, /** @type {string[]} */ lines, name = '') =>
        lines.length
          ? `<p class="b-compare-head">${words}</p><ul class="b-compare-list">${lines.map((one) => `<li>${sign(name, 'sm')}<span>${esc(one)}</span></li>`).join('')}</ul>`
          : '';
      return items.length
        ? `<div${box(`b-compare b-compare-${items.length}`, 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));gap:1rem')}>${items
            .map(
              (/** @type {any} */ one) =>
                `<div${how.inline ? ` style="${EDGE}"` : ''}><p class="b-compare-name"><b>${esc(one.name)}</b></p>${one.line ? `<p class="b-compare-line">${esc(one.line)}</p>` : ''}${list('For', one.good, 'check')}${list('Against', one.bad, 'close')}</div>`,
            )
            .join('')}</div>`
        : '';
    }
    case 'timeline':
      return `<ol${box('b-timeline')}>${block.items.map((/** @type {any} */ one) => `<li>${one.when ? `<small>${esc(one.when)}</small>` : ''}${one.when && one.name && how.inline ? '<br>' : ''}${one.name ? `<b>${esc(one.name)}</b>` : ''}${one.html ? `<p>${inline(one.html)}</p>` : ''}</li>`).join('')}</ol>`;
    case 'work': {
      if (!block.slug || !block.title) return '';
      const [place, name, picture] = WORKS[block.kind];
      const turn = how.inline ? '<br>' : '';
      const youtube = THUMB.exec(block.image)?.[1];
      const address = youtube
        ? (how.still?.(youtube) ?? `${HOME}${block.image}`)
        : may(block.image);
      const pic = address
        ? `<img src="${esc(address)}" alt="${esc(block.alt)}" loading="lazy" decoding="async"${how.inline ? ' style="flex:0 1 11rem;width:11rem;height:auto;border-radius:.5rem"' : ''}>`
        : how.inline
          ? ''
          : `<span class="b-work-none">${sign(picture, 'lg')}</span>`;
      return `<div${box('b-card-box')}><a class="b-card b-work" href="${how.inline ? HOME : ''}/${place}/${block.slug}/"${how.inline ? ` style="display:flex;flex-wrap:wrap;gap:1rem;align-items:center;${EDGE}"` : ''}>${pic}<span class="b-card-says"${how.inline ? ' style="flex:1 1 12rem"' : ''}><small>${[name, block.says].filter(Boolean).map(esc).join(' · ')}</small>${turn}<b>${esc(block.title)}</b>${block.line ? `${turn}<span>${esc(block.line)}</span>` : ''}</span>${sign('right')}</a></div>`;
    }
    case 'letter': {
      const [title, line] = [block.title || LETTER[0], block.line || LETTER[1]];
      return `<div${box('b-letter', EDGE)}><p class="b-letter-title">${sign('mail')}<b>${esc(title)}</b></p><p>${esc(line)}</p>${how.letter?.({ title, line }) ?? `<p class="sw-btns"><a class="sw-btn sw-btn-main" href="${HOME}/#foot-email">Get the newsletter</a></p>`}</div>`;
    }
    case 'map':
      return drawMap(block, how, box);
    case 'advert':
      // The theme of the blog fills it, where adverts are on. In an email it is an empty line.
      return how.inline
        ? `<div class="b-advert" data-advert="${block.unit}"></div>`
        : (how.advert?.(block.unit) ?? '');
    case 'card': {
      const says = `<span class="b-card-says"><b>${esc(block.title)}</b>${block.line ? `<span>${esc(block.line)}</span>` : ''}${block.price || block.words ? `<small>${[block.price, block.words].filter(Boolean).map(esc).join(' · ')}</small>` : ''}</span>`;
      const pic = may(block.image)
        ? `<img src="${esc(block.image)}" alt="${esc(block.alt)}" loading="lazy" decoding="async">`
        : '';
      const styles =
        'display:flex;flex-wrap:wrap;gap:1rem;padding:1rem;border:1px solid rgb(127 127 127/.3);border-radius:.875rem';
      return block.href
        ? `<div${box('b-card-box')}><a class="b-card" href="${esc(block.href)}"${how.inline ? ` style="${styles}"` : ''}>${pic}${says}${sign('right')}</a></div>`
        : `<div${box('b-card-box')}><div class="b-card"${how.inline ? ` style="${styles}"` : ''}>${pic}${says}</div></div>`;
    }
    case 'section':
      return `<section${box(`b-section${block.ground ? ` b-ground-${block.ground}` : ''}`, block.ground ? 'padding:1.5rem;border-radius:1.25rem;background:rgb(127 127 127/.1)' : '')}>${inside(block.kids)}</section>`;
    case 'columns':
      return `<div${box('b-columns', 'display:flex;flex-wrap:wrap;gap:1.5rem')}>${block.columns.map((/** @type {Block[]} */ kids, /** @type {number} */ i) => `<div class="b-of-${block.shares[i]}"${how.inline ? ` style="flex:${block.shares[i]} 1 ${block.shares[i] * 2}rem;min-width:0"` : ''}>${inside(kids)}</div>`).join('')}</div>`;
    case 'grid':
      return `<div${box(`b-grid b-across-${block.across}`, `display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,${40 / block.across}rem),1fr));gap:1.5rem`)}>${block.cells.map((/** @type {Block[]} */ kids) => `<div>${inside(kids)}</div>`).join('')}</div>`;
    case 'html':
      return `<div${box('b-html')}>${wholeHtml(block.html, how.picture)}</div>`;
    case 'markdown':
      return how.markdown?.(block.text) ?? `<pre>${esc(block.text)}</pre>`;
    default:
      return '';
  }
}
/** Each block as markup, apart: something may stand between two. @param {unknown} blocks @param {How} [how] */
export const drawnEach = (blocks, how = {}) => tidy(blocks).map((block) => draw(block, how));
/** @param {unknown} blocks @param {How} [how] */
export const drawn = (blocks, how) => drawnEach(blocks, how).join('');

// ---- from Markdown -------------------------------------------------------------------------------

/** What this file does not read. The piece it was found in stays Markdown. */
class Unknown extends Error {}
const PUNCTUATION = /[!-/:-@[-`{-~]/;
/** @param {string} text */
const asHtml = (text) =>
  text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c);

/** Markdown inside a line, as `inline` HTML. Throws at the first thing that is not sure. @param {string} text @param {boolean} [linked] inside a link: no address is a link there @returns {string} */
export function lineOf(text, linked = false) {
  let html = '';
  let i = 0;
  /** @param {RegExp} pattern */
  const here = (pattern) => {
    pattern.lastIndex = i;
    return pattern.exec(text);
  };
  while (i < text.length) {
    const c = text[i];
    const before = text[i - 1] ?? ' ';
    let found;
    if (c === '\\') {
      if (text[i + 1] === '\n') html += '<br>';
      else if (PUNCTUATION.test(text[i + 1] ?? '')) html += asHtml(text[i + 1]);
      else {
        html += '\\';
        i -= 1;
      }
      i += 2;
    } else if (c === '`') {
      found = here(/(`+)([^`]+)\1(?!`)/y);
      if (!found) throw new Unknown('code');
      const code = found[2].replace(/\n/g, ' ');
      html += `<code>${asHtml(/^ .*[^ ].* $/.test(code) ? code.slice(1, -1) : code)}</code>`;
      i += found[0].length;
    } else if (c === '!' && text[i + 1] === '[') throw new Unknown('picture');
    else if (c === '[') {
      found = here(/\[((?:[^[\]\\`<]|\\.)*)\]\((?:<([^<>\n]*)>|([^\s()<>\\]+))\)/y);
      if (found) {
        const address = decoded(found[2] ?? found[3]);
        if (!linkTo(address) || /&\w+;/.test(found[2] ?? found[3])) throw new Unknown('link');
        html += `<a href="${esc(address)}">${lineOf(found[1], true)}</a>`;
        i += found[0].length;
      } else if (here(/\[[^\]]*\]\s*[([:]/y)) throw new Unknown('link');
      else {
        html += '[';
        i += 1;
      }
    } else if (c === '*' || c === '_' || c === '~') {
      const run = /** @type {RegExpExecArray} */ (here(/([*_~])\1*/y))[0];
      const after = text[i + run.length] ?? ' ';
      if (/\s/.test(before) && /\s/.test(after)) html += run;
      else if (c === '_' && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after))
        html += run;
      else {
        if (run.length > 3 || (c === '~' && run.length !== 2) || /\s/.test(after))
          throw new Unknown('sign');
        if (/[\p{L}\p{N}]/u.test(before) && c === '_') throw new Unknown('sign');
        const from = i + run.length;
        // To the next run of the same signs. Another length in between is not sure.
        const signs = new RegExp(`\\\\.|\`[^\`]*\`|\\${c}+`, 'gs');
        signs.lastIndex = from;
        let end = -1;
        /** @type {string[]} */
        const nested = [];
        for (let one = signs.exec(text); one; one = signs.exec(text)) {
          if (one[0][0] !== c) continue;
          if (one[0].length === run.length && !nested.length) {
            end = one.index;
            break;
          }
          if (one[0].length >= run.length) throw new Unknown('sign');
          if (nested.length) nested.pop();
          else nested.push(one[0]);
        }
        if (end < 0 || /\s/.test(text[end - 1]) || end === from) throw new Unknown('sign');
        const next = text[end + run.length] ?? ' ';
        if (/[\p{L}\p{N}]/u.test(next) && (c === '_' || !/[\p{L}\p{N}]/u.test(text[end - 1])))
          throw new Unknown('sign');
        const inner = lineOf(text.slice(from, end), linked);
        html +=
          c === '~'
            ? `<s>${inner}</s>`
            : run.length === 1
              ? `<em>${inner}</em>`
              : run.length === 2
                ? `<strong>${inner}</strong>`
                : `<em><strong>${inner}</strong></em>`;
        i = end;
      }
      i += run.length;
    } else if (c === '<') {
      found = here(/<(https?:\/\/[^\s<>&]+)>/y);
      if (found) {
        html += `<a href="${esc(found[1])}">${asHtml(found[1])}</a>`;
        i += found[0].length;
      } else if (here(/<[a-z/!?]/iy)) throw new Unknown('html');
      else {
        html += '&lt;';
        i += 1;
      }
    } else if (c === '&') {
      if (here(/&#?\w+;/y)) throw new Unknown('letter');
      html += '&amp;';
      i += 1;
    } else if (c === '\n') {
      if (/ {2,}$/.test(text.slice(0, i))) html = `${html.trimEnd()}<br>`;
      else html += ' ';
      i += 1;
    } else {
      found = linked ? null : here(/https?:\/\/[^\s<]+/iy);
      if (found && !/[\p{L}\p{N}]/u.test(before)) {
        const address = found[0].replace(/[?!.,:*_~'"]+$/, '');
        if (/[()&;*_~`\\[\]]/.test(address.replace(/_(?=\w)/g, ''))) throw new Unknown('address');
        html += `<a href="${esc(address)}">${asHtml(address)}</a>`;
        i += address.length;
      } else if (!linked && here(/www\.\w/iy) && !/\w/.test(before)) throw new Unknown('address');
      else {
        found = linked || /[\w.+-]/.test(before) ? null : here(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/y);
        if (found) {
          const address = found[0].replace(/[.]+$/, '');
          if (/[-_]$/.test(address)) throw new Unknown('address');
          html += `<a href="mailto:${esc(address)}">${asHtml(address)}</a>`;
          i += address.length;
        } else {
          html += asHtml(c);
          i += 1;
        }
      }
    }
  }
  return html;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\n]*)$/;
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +)(\S.*)$/;
const TABLE_LINE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const FRAME =
  /^<figure class="kg-card kg-embed-card"><iframe [^>]*src="https:\/\/www\.youtube-nocookie\.com\/embed\/([\w-]{11})"[^>]*><\/iframe><\/figure>$/;

/** @param {string} row */
const cellsOf = (row) => {
  if (/\\\||`/.test(row)) throw new Unknown('table');
  return row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => lineOf(cell.trim()));
};
/** The lines of one list, or a throw. @param {string[]} lines @returns {Block} */
const listFrom = (lines) => {
  /** @type {{ indent: number, inner: number }[]} */
  const levels = [];
  /** @type {{ words: string, depth: number }[]} */
  const items = [];
  let ordered;
  let sign;
  let start = 1;
  let apart = false;
  for (const line of lines) {
    if (!line.trim()) {
      apart = true;
      continue;
    }
    const found = ITEM.exec(line);
    if (!found) {
      const last = items.at(-1);
      const indent = /^ */.exec(line)?.[0].length ?? 0;
      if (!last || apart || indent < (levels[last.depth]?.inner ?? 0)) throw new Unknown('list');
      if (/^\s*([>#`~|<]|\d+[.)] |[-+*] )/.test(line)) throw new Unknown('list');
      last.words += `\n${line.trimStart()}`;
      continue;
    }
    apart = false;
    const [, space, mark, gap, words] = found;
    if (
      gap.length > 4 ||
      RULE.test(words) ||
      /^\[[ xX]\] |^([>#]|```|~~~|\||[-+*] |\d+[.)] )/.test(words)
    )
      throw new Unknown('list');
    const indent = space.length;
    while (levels.length && indent < (levels.at(-1)?.indent ?? 0)) levels.pop();
    const now = levels.at(-1);
    if (!now || indent >= now.inner)
      levels.push({ indent, inner: indent + mark.length + gap.length });
    else if (indent !== now.indent) throw new Unknown('list');
    else now.inner = indent + mark.length + gap.length;
    const numbered = /\d/.test(mark);
    ordered ??= numbered;
    sign ??= mark.at(-1);
    if (numbered !== ordered || (!levels[1] && mark.at(-1) !== sign)) throw new Unknown('list');
    if (!items.length && numbered) start = Number.parseInt(mark, 10);
    items.push({ words, depth: levels.length - 1 });
  }
  // A line that is empty in the middle makes paragraphs of the items: the same words, drawn wider.
  return {
    type: 'list',
    ordered: ordered === true,
    ...(ordered && start !== 1 && { start }),
    items: items.map(({ words, depth }) => ({ html: lineOf(words), depth })),
  };
};

/**
 * Markdown as blocks. What is not sure stays a block of Markdown, letter by letter.
 * @param {string} markdown @returns {Block[]}
 */
export function fromMarkdown(markdown) {
  const text = String(markdown ?? '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return [];
  // A name for a link can be used anywhere above it: such a text is one piece.
  if (/^ {0,3}\[[^\]\n]+\]:/m.test(text) || /\t/.test(text.replace(/```[\s\S]*?```/g, '')))
    return [{ type: 'markdown', text }];
  const lines = text.split('\n');
  /** @type {Block[]} */
  const blocks = [];
  let at = 0;
  /** @param {number} to @param {() => Block | Block[]} read */
  const piece = (to, read) => {
    const source = lines.slice(at, to);
    at = to;
    try {
      blocks.push(...[read()].flat());
    } catch (error) {
      if (!(error instanceof Unknown)) throw error;
      const last = blocks.at(-1);
      const words = source.join('\n').replace(/\n+$/, '');
      // Two pieces that are not known stay one: a line between them can mean something.
      if (last?.type === 'markdown') last.text += `\n\n${words}`;
      else blocks.push({ type: 'markdown', text: words });
    }
  };
  /** @param {number} from @param {(line: string) => boolean} while_ */
  const run = (from, while_) => {
    let to = from;
    while (to < lines.length && while_(lines[to])) to += 1;
    return to;
  };
  const full = (/** @type {string} */ line) => !!line.trim();
  while (at < lines.length) {
    const line = lines[at];
    if (!full(line)) {
      at += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    const heading = HEADING.exec(line);
    if (fence) {
      const [, sign, language] = fence;
      const end = new RegExp(`^ {0,3}\\${sign[0]}{${sign.length},}[ \\t]*$`);
      const close = run(at + 1, (one) => !end.test(one));
      const inside = lines.slice(at + 1, close);
      piece(Math.min(close + 1, lines.length), () => {
        if (/^ /.test(line)) throw new Unknown('code');
        return {
          type: 'code',
          language: /^[\w+#.-]{1,20}$/.test(language.trim()) ? language.trim() : '',
          text: inside.join('\n'),
        };
      });
    } else if (/^ {4}/.test(line))
      piece(run(at, full), () => {
        throw new Unknown('code');
      });
    else if (RULE.test(line)) piece(at + 1, () => ({ type: 'divider' }));
    else if (heading) {
      piece(at + 1, () => ({
        type: 'heading',
        level: Math.min(4, Math.max(2, heading[1].length)),
        html: lineOf(heading[2] ?? ''),
      }));
    } else if (/^ {0,3}>/.test(line)) {
      const to = run(at, full);
      const source = lines.slice(at, to);
      piece(to, () => {
        const inside = source.map((one) => /^ {0,3}> ?(.*)$/.exec(one)?.[1]);
        if (
          inside.some(
            (one) =>
              one === undefined ||
              !one.trim() ||
              RULE.test(one) ||
              /^ {0,3}([>#|]|```|~~~|[-*+=] |\d+[.)] |<|=+$|-+$| {4})/.test(one),
          )
        )
          throw new Unknown('quote');
        const last = inside.length > 1 ? /^(?:—|–|--) (.+)$/.exec(inside.at(-1) ?? '') : null;
        if (last && PUNCTUATION.test(last[1].replace(/[.,'’-]/g, ''))) throw new Unknown('quote');
        const words = (last ? inside.slice(0, -1) : inside).join('\n').replace(/\\$| +$/, '');
        return { type: 'quote', html: lineOf(words), by: last?.[1] ?? '' };
      });
    } else if (ITEM.test(line) && /^ {0,3}\S/.test(line)) {
      // A list goes on over an empty line when an item or an indented line follows it.
      let to = at;
      for (;;) {
        to = run(to, full);
        const next = run(to, (one) => !full(one));
        const item = ITEM.exec(lines[next] ?? '');
        // Dashes after numbers, at the left: another list.
        if (item && !item[1] && /\d/.test(item[2]) !== /^ *\d/.test(line)) break;
        if (item || /^ {2,}\S/.test(lines[next] ?? '')) to = next;
        else break;
      }
      const source = lines.slice(at, to);
      piece(to, () => listFrom(source));
    } else if (/^ {0,3}</.test(line) && !/^ {0,3}<https?:/.test(line)) {
      const id = FRAME.exec(line.trim())?.[1];
      piece(id ? at + 1 : run(at, full), () => {
        if (!id) throw new Unknown('html');
        return { type: 'youtube', id, caption: '' };
      });
    } else if (
      line.includes('|') &&
      TABLE_LINE.test(lines[at + 1] ?? '') &&
      lines[at + 1].includes('-')
    ) {
      const to = run(at, full);
      const source = lines.slice(at, to);
      piece(to, () => {
        const head = cellsOf(source[0]);
        if (cellsOf(source[1]).length !== head.length) throw new Unknown('table');
        const rows = source.slice(2).map((row) => {
          if (!row.includes('|')) throw new Unknown('table');
          const cells = cellsOf(row);
          return head.map((_, i) => cells[i] ?? '');
        });
        return { type: 'table', head: true, rows: [head, ...rows] };
      });
    } else {
      const to = run(
        at + 1,
        (one) =>
          full(one) &&
          !FENCE.test(one) &&
          !HEADING.test(one) &&
          !RULE.test(one) &&
          !/^ {0,3}(>|[-*+] +\S|1[.)] +\S)/.test(one) &&
          !/^ {0,3}<[a-z/!]/i.test(one),
      );
      const source = lines.slice(at, to);
      const next = lines[to] ?? '';
      if (
        /^ {0,3}(=+|-+)[ \t]*$/.test(next) ||
        source.slice(1).some((one) => /^ {0,3}=+[ \t]*$/.test(one))
      )
        piece(run(at, full), () => {
          throw new Unknown('heading');
        });
      else
        piece(to, () => {
          const words = source
            .map((one) => one.trimStart())
            .join('\n')
            .trimEnd();
          const image =
            /^!\[((?:[^[\]\\*_`<&]|\\[[\]])*)\]\((?:<([^<>\n]*)>|([^\s()<>]+))(?: "([^"\\&*_`<[]*)")?\)$/.exec(
              words,
            );
          if (image) {
            const src = fileAt(image[2] ?? image[3]);
            if (!src) throw new Unknown('picture');
            return {
              type: 'image',
              src,
              alt: image[1].replace(/\\([[\]])/g, '$1'),
              caption: asHtml(image[4] ?? ''),
            };
          }
          return { type: 'text', html: lineOf(words) };
        });
    }
  }
  return tidy(blocks);
}

// ---- to Markdown ---------------------------------------------------------------------------------

/** @param {string} text */
const asMarkdown = (text) =>
  text
    .replace(/[\\`*[\]<~|]/g, '\\$&')
    .replace(/_/g, (sign, at) =>
      /[\p{L}\p{N}]/u.test(text[at - 1] ?? '') && /[\p{L}\p{N}]/u.test(text[at + 1] ?? '')
        ? sign
        : '\\_',
    )
    .replace(/&(?=#?\w+;)/g, '\\&');
/** @type {Record<string, string>} */
const SIGNS = { strong: '**', em: '*', s: '~~' };
/** Words of one line as Markdown. @param {string} html @param {string} [turn] what a new line is */
export function lineTo(html, turn = '\\\n') {
  const { tokens } = readHtml(inline(html));
  let out = '';
  /** @type {{ tag: string, from: string, href: string }[]} */
  const open = [];
  for (const { text, open: tag, close, attrs } of tokens) {
    if (text !== undefined)
      out += open.at(-1)?.tag === 'code' ? text : asMarkdown(text.replace(/\s+/g, ' '));
    else if (tag === 'br') out = out.trimEnd() + turn;
    else if (tag) {
      open.push({ tag, from: out, href: attrs?.[0]?.[1] ?? '' });
      out = '';
    } else {
      const { tag: name = '', from = '', href = '' } = open.pop() ?? {};
      const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(out) ?? ['', '', out, ''];
      const sign = SIGNS[name] ?? '';
      const made = !words
        ? ''
        : name === 'a'
          ? `[${words}](<${href.replace(/[<>]/g, encodeURIComponent)}>)`.replace(
              /\(<([^\s()<>&\\]+)>\)$/,
              '($1)',
            )
          : name === 'code' && close
            ? `\`${words.replace(/`/g, "'")}\``
            : `${sign}${words}${sign}`;
      out = `${from}${before}${made}${after}`;
    }
  }
  return out
    .split('\n')
    .map((line) =>
      line.replace(/^(\s*)(#{1,6}(?=\s|$)|[-+>=]|\d+(?=[.)]))/, (_, space, sign) =>
        /\d/.test(sign) ? `${space}${sign}\\` : `${space}\\${sign}`,
      ),
    )
    .join('\n')
    .trim();
}
/** @param {string} html */
const oneLine = (html) => lineTo(html, ' ');

/**
 * Blocks as Markdown, for whatever reads only words: the search, a site that is older than the
 * blocks, a copy of the text. What Markdown has no sign for is written as plainly as it goes.
 * @param {Block[]} blocks @returns {string}
 */
export const toMarkdown = (blocks) =>
  blocks
    .map((block) => {
      const link = (/** @type {string} */ words, /** @type {string} */ href) =>
        `[${asMarkdown(words)}](${/[\s()]/.test(href) ? `<${href}>` : href})`;
      switch (block.type) {
        case 'text':
          return lineTo(block.html);
        case 'heading':
          return block.html ? `${'#'.repeat(block.level)} ${oneLine(block.html)}` : '';
        case 'list': {
          /** @type {number[]} */
          const counts = [];
          return block.items
            .map((/** @type {any} */ item) => {
              counts.length = item.depth + 1;
              counts[item.depth] =
                (counts[item.depth] ?? (item.depth ? 0 : (block.start ?? 1) - 1)) + 1;
              const space = ' '.repeat((block.ordered ? 4 : 2) * item.depth);
              return `${space}${block.ordered ? `${counts[item.depth]}.` : '-'} ${oneLine(item.html)}`;
            })
            .join('\n');
        }
        case 'quote':
          return `${lineTo(block.html)}${block.by ? `\n— ${[block.by, block.role].filter(Boolean).join(', ')}` : ''}`.replace(
            /^/gm,
            '> ',
          );
        case 'callout':
          return `> ${lineTo(block.html).replace(/\n/g, '\n> ')}`;
        case 'code': {
          const sign = /```/.test(block.text) ? '~~~~' : '```';
          return `${sign}${block.language}\n${block.text}\n${sign}`;
        }
        case 'image':
          return block.src
            ? `![${asMarkdown(block.alt)}](${block.src}${block.caption ? ` "${wordsOf(block.caption).replace(/["\\\n]/g, ' ')}"` : ''})`
            : '';
        case 'gallery':
          return block.images
            .map((/** @type {any} */ one) => `![${asMarkdown(one.alt)}](${one.src})`)
            .join('\n\n');
        case 'video':
          return block.src ? link(wordsOf(block.caption) || 'Video', block.src) : '';
        case 'audio':
        case 'file':
          return block.src ? link(block.name || 'File', block.src) : '';
        case 'youtube':
          return block.id
            ? link(
                wordsOf(block.caption) || 'Video',
                `https://www.youtube.com/watch?v=${block.id}${block.start ? `&t=${block.start}s` : ''}`,
              )
            : '';
        case 'button':
          return block.href ? link(block.words || block.href, block.href) : '';
        case 'toggle':
          return `**${oneLine(block.title)}**\n\n${toMarkdown(block.kids)}`;
        case 'divider':
          return '---';
        case 'table': {
          const rows = block.head
            ? block.rows
            : [block.rows[0]?.map(() => '') ?? [], ...block.rows];
          const [head = [], ...rest] = rows.map((/** @type {string[]} */ row) => row.map(oneLine));
          const line = (/** @type {string[]} */ cells) => `| ${cells.join(' | ')} |`;
          return [line(head), line(head.map(() => '---')), ...rest.map(line)].join('\n');
        }
        case 'facts':
        case 'steps':
        case 'timeline':
          return `${block.title ? `**${asMarkdown(block.title)}**\n\n` : ''}${block.items
            .map(
              (/** @type {any} */ one, /** @type {number} */ i) =>
                `${block.type === 'steps' ? `${i + 1}.` : '-'} ${[one.when && `${asMarkdown(one.when)}:`, one.name && `**${asMarkdown(one.name)}**`, oneLine(one.html)].filter(Boolean).join(' ')}`,
            )
            .join('\n')}`;
        case 'compare':
          return block.items
            .map((/** @type {any} */ one) =>
              [
                [one.name && `**${asMarkdown(one.name)}**`, asMarkdown(one.line)]
                  .filter(Boolean)
                  .join(' '),
                [
                  ...one.good.map((/** @type {string} */ words) => `- For: ${asMarkdown(words)}`),
                  ...one.bad.map(
                    (/** @type {string} */ words) => `- Against: ${asMarkdown(words)}`,
                  ),
                ].join('\n'),
              ]
                .filter(Boolean)
                .join('\n\n'),
            )
            .join('\n\n');
        case 'work':
          return block.slug && block.title
            ? [
                link(block.title, `${HOME}/${WORKS[block.kind][0]}/${block.slug}/`),
                asMarkdown(block.line),
              ]
                .filter(Boolean)
                .join('\n\n')
            : '';
        case 'map':
          return block.places
            .filter((/** @type {any} */ one) => one.name)
            .map(
              (/** @type {any} */ one, /** @type {number} */ i) =>
                `${i + 1}. ${[`**${asMarkdown(one.name)}**`, asMarkdown(one.line)].filter(Boolean).join(' ')}`,
            )
            .join('\n');
        case 'faq':
          return block.items
            .map((/** @type {any} */ one) => `**${asMarkdown(one.name)}**\n\n${lineTo(one.html)}`)
            .join('\n\n');
        case 'card':
          return [
            block.href
              ? link(block.title || block.href, block.href)
              : `**${asMarkdown(block.title)}**`,
            asMarkdown([block.line, block.price].filter(Boolean).join(' ')),
          ]
            .filter(Boolean)
            .join('\n\n');
        case 'section':
          return toMarkdown(block.kids);
        case 'columns':
          return block.columns.map(toMarkdown).join('\n\n');
        case 'grid':
          return block.cells.map(toMarkdown).join('\n\n');
        case 'html':
          return asMarkdown(wordsOf(block.html).replace(/\s+/g, ' ').trim());
        case 'markdown':
          return block.text;
        default:
          return '';
      }
    })
    .filter((words) => words.trim())
    .join('\n\n');
/** How many words somebody reads. @param {Block[]} blocks */
export const countWords = (blocks) =>
  (wordsOf(drawn(blocks)).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
