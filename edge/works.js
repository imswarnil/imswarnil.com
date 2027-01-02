/**
 * The pages of courses, lessons, projects and videos (videos.js). They are written in the console and kept in AWS, so
 * they are not files of the built site: the Worker asks for one (WORKS, the console's own Worker at
 * library.imswarnil.com), and writes it into the empty page the site was built with (/shell/).
 * Whatever is published there is here a minute later, without a build.
 *
 * Every text is escaped. Markdown can make no HTML of its own, and no address but https and mailto.
 */
import { Marked } from 'marked';
import { DRAWINGS } from '../apps/web/src/icons.ts';
import { nil } from '../apps/web/src/nil.ts';
import site from '../apps/web/site.json' with { type: 'json' };
import { advert, inText, letIn } from './adverts.js';
import { asksIn, drawn } from './blocks.js';
import { asPart, fileList, inOrder, quiz, tryIt } from './lesson.js';
import { answerPage, collectionList, COLLECTIONS, tripPage } from './collections.js';
import { poster } from './poster.js';
import { routeOf } from './route.js';
import { ordered, settled } from './settings.js';
import { chapterList, clock, FIRST, screen, videoPage, videosPage, withFirst } from './videos.js';

/** @typedef {keyof typeof DRAWINGS} IconName */
/** @typedef {{ title: string, slug: string, kind: string, minutes: number, seconds?: number }} InList */
/** @typedef {import('./settings.js').All} All */
/**
 * @typedef {{ title: string, slug: string, line: string, image: string, alt: string, tags: string[],
 *   words: string, blocks?: unknown[], sample: boolean, updatedAt: string, level?: string, learn?: string[],
 *   needs?: string[], who?: string, weeks?: number, hours?: number, stage?: string, year?: string, links?: { name: string, address: string }[],
 *   lessons?: number, minutes?: number, role?: string, built?: string[],
 *   repo?: { language: string, stars: number, licence: string, pushed: string } | null }} Work
 * @typedef {InList & { video: string, words: string, blocks?: unknown[], updatedAt: string,
 *   chapters?: { at: number, name: string }[], quality?: string,
 *   files: { name: string, address: string }[], goal?: string, serves?: string[], parts?: string[],
 *   task?: import('./lesson.js').Task | null, questions: import('./lesson.js').Question[] }} Lesson
 * @typedef {{ name: string, goal?: string, opens?: string, lessons: InList[] }} Unit
 *   opens: the day it opens, as long as it is closed
 * @typedef {{ work: Work, draft: boolean, sections?: Unit[], lesson?: Lesson }} One
 * @typedef {{ title: string, description: string, path: string, main: string, trail: [string, string][],
 *   index: boolean, wide?: boolean, ruled?: boolean, image?: string, data?: Record<string, unknown>[] }} Page
 */

const KINDS = /** @type {const} */ ({
  course: { base: '/courses/', name: 'Courses', icon: 'cap' },
  project: { base: '/projects/', name: 'Projects', icon: 'box' },
});
/** @type {Record<string, [string, IconName]>} */
const LESSON = {
  video: ['Video', 'play'],
  text: ['Article', 'page'],
  task: ['Something to do', 'pen'],
  quiz: ['Questions', 'help'],
};
/** @type {Record<string, string>} */
const LEVEL = { beginner: 'From nothing', intermediate: 'Some practice', advanced: 'Advanced' };
/** @type {Record<string, string>} */
const STAGE = { idea: 'An idea', building: 'Being built', live: 'Online', done: 'Finished' };

/** @param {unknown} text */
export const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** @param {IconName} name */
export const icon = (name, size = '') =>
  `<svg class="sw-icon${size && ` sw-icon-${size}`}${name.startsWith('brand-') ? ' sw-brand' : ''}" viewBox="0 0 24 24" aria-hidden="true">${DRAWINGS[name]}</svg>`;
/** An icon in place of a word: the word is its name and its tooltip. @param {string} word @param {IconName} name */
const sign = (word, name, more = '') =>
  `<span class="sw-tip" role="img" aria-label="${esc(word)}" data-sw-tip="${esc(word)}"${more}>${icon(name)}</span>`;
/** @param {number} minutes */
export const long = (minutes) => {
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ');
};
/** @param {number} n @param {string} one */
export const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** @param {string} at */
export const day = (at) =>
  new Date(at).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
/** For a search engine: a whole sentence's worth, never cut inside a word. @param {string} text */
export const short = (text) => {
  const plain = text.replace(/\s+/g, ' ').trim();
  return plain.length <= 160 ? plain : `${plain.slice(0, 157).replace(/\s+\S*$/, '')}...`;
};

/** An address a reader may be sent to. @param {string} href */
const safe = (href) => /^(https?:\/\/|mailto:|\/(?![/\\])|#)/i.test(href);
/** The library, its old name (media), and the blog. */
const PICTURE = /^https:\/\/(library|media|blog)\.imswarnil\.com\//;
const marked = new Marked({
  gfm: true,
  renderer: {
    html: ({ text }) => esc(text),
    // The page has its title already, so the largest heading in the text is one step down.
    heading({ tokens, depth }) {
      const level = Math.min(Math.max(depth, 2), 4);
      return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>\n`;
    },
    link({ href, tokens }) {
      const words = this.parser.parseInline(tokens);
      return safe(href) ? `<a href="${esc(href)}">${words}</a>` : words;
    },
    image({ href, text, title }) {
      if (!PICTURE.test(href)) return esc(text);
      const picture = `<img src="${esc(href)}" alt="${esc(text)}" loading="lazy" decoding="async">`;
      return title
        ? `<span class="site-figure">${picture}<small>${esc(title)}</small></span>`
        : picture;
    },
    code: ({ text }) =>
      `<div class="sw-code sw-code-plain"><pre tabindex="0"><code>${esc(text)}</code></pre></div>\n`,
    table(token) {
      /** @param {'th' | 'td'} tag @param {{ tokens: import('marked').Token[] }[]} cells */
      const row = (tag, cells) =>
        `<tr>${cells.map(({ tokens }) => `<${tag}${tag === 'th' ? ' scope="col"' : ''}>${this.parser.parseInline(tokens)}</${tag}>`).join('')}</tr>`;
      return `<div class="sw-table"><table><thead>${row('th', token.header)}</thead><tbody>${token.rows.map((cells) => row('td', cells)).join('')}</tbody></table></div>\n`;
    },
  },
});
/** @param {string} words */
export const written = (words) => /** @type {string} */ (marked.parse(words));
/** The form of the newsletter is put here once it is known whether the site has one (letters, below). */
const LETTER = '<!--letter-->';
/** What an advert in a text is on our pages. */
const PLACE = /** @type {const} */ ({ article: 'article', display: 'rectangle', feed: 'feed' });
/**
 * The text of a work. Written as blocks it is drawn by blocks.js, which cleans and escapes all of it once more
 * here; from before that it is Markdown.
 * @param {{ words: string, blocks?: unknown[] }} one
 * @param {{ site: All['site'], ads: boolean, place: string }} [where]  without it an advert in the text is left out
 */
export const texted = ({ words, blocks }, where) =>
  blocks?.length
    ? drawn(blocks, {
        icon: (name, size) => icon(/** @type {IconName} */ (name), size),
        markdown: written,
        picture: (address) => PICTURE.test(address),
        still: (id) => `/thumb/${id}.jpg`,
        route: routeOf,
        letter: () => LETTER,
        advert: (unit) =>
          where
            ? advert(
                PLACE[/** @type {keyof typeof PLACE} */ (unit)],
                where.site,
                where.ads,
                where.place,
              )
            : '',
      })
    : words && written(words);
/** One advert of our own in a long text, when its writer put none in. @param {string} text @param {string} ad */
export const withAdvert = (text, ad) => (text.includes(' data-sw-ad="') ? text : inText(text, ad));
/** The questions of a text, for a search engine. @param {{ blocks?: unknown[] }} one @returns {Record<string, unknown>[]} */
export const asked = ({ blocks }) => {
  const all = asksIn(blocks ?? []);
  return all.length
    ? [
        {
          '@type': 'FAQPage',
          mainEntity: all.map(({ question, answer }) => ({
            '@type': 'Question',
            name: question,
            acceptedAnswer: { '@type': 'Answer', text: answer },
          })),
        },
      ]
    : [];
};
/** A form where the site has one, as in its foot; without one there is nothing to sign up to. @param {string} html @param {string} shell */
function letters(html, shell) {
  if (!html.includes(LETTER)) return html;
  const [, to] =
    /<form[^>]* action="([^"]+)"[^>]*>(?:(?!<\/form>)[\s\S])*? id="foot-email"/.exec(shell) ?? [];
  if (!to)
    return html.replace(/<div class="b-letter(?:(?!<\/div>)[\s\S])*?<!--letter--><\/div>/g, '');
  let n = 0;
  return html.replaceAll(LETTER, () => {
    n += 1;
    return `<form method="post" action="${to}"><div class="sw-ask"><label class="sw-sr" for="letter-${n}">Email address</label><input class="sw-input" id="letter-${n}" name="email" type="email" autocomplete="email" inputmode="email" maxlength="254" placeholder="you@example.com" required><button class="sw-btn sw-btn-main" type="submit">${icon('send', 'sm')}Subscribe</button></div><div class="sw-sr" aria-hidden="true"><label for="letter-website-${n}">Leave this field empty</label><input id="letter-website-${n}" name="website" type="text" tabindex="-1" autocomplete="off"></div></form>`;
  });
}

// ---- the parts of a page -------------------------------------------------------------------

/** @param {[string, string][]} trail  name and path; the last one is this page */
export const crumbs = (trail) =>
  `<nav class="sw-crumbs" aria-label="Where you are"><ol>${trail
    .map(([name, path], i) =>
      i === trail.length - 1
        ? `<li><span aria-current="page">${esc(name)}</span></li>`
        : `<li><a href="${esc(path)}">${i ? '' : icon('home', 'xs')}${esc(name)}</a></li>`,
    )
    .join('')}</ol></nav>`;
/** @param {IconName} name @param {string} title @param {string} id @param {string} [says] @param {[string, string]} [more] */
export const head = (name, title, id, says = '', more) =>
  `<div class="sw-head">${icon(name)}<h2 class="sw-head-title" id="${id}">${esc(title)}</h2>${says && `<span class="sw-head-says">${esc(says)}</span>`}${more ? `<a class="sw-more" href="${more[0]}">${more[1]}${icon('right', 'sm')}</a>` : ''}</div>`;
/** @param {string[]} items */
const list = (items) => `<ul>${items.map((one) => `<li>${esc(one)}</li>`).join('')}</ul>`;
/** @param {[string, string | undefined][]} facts */
export const facts = (facts) =>
  `<dl class="sw-facts">${facts
    .filter(([, value]) => value)
    .map(([name, value]) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`)
    .join('')}</dl>`;
/** @param {string} image @param {string} alt */
export const picture = (image, alt, more = '') =>
  `<img src="${esc(image)}" alt="${esc(alt)}" decoding="async"${more}>`;
/** What is not real yet, or not out yet, says so. @param {{ sample: boolean }} work @param {boolean} draft */
export const marks = (work, draft) =>
  [
    draft && `<span class="sw-tag">${icon('pen')}Draft, only you see this</span>`,
    work.sample && `<span class="sw-tag">${icon('info')}Sample</span>`,
  ]
    .filter(Boolean)
    .join('');
/** How much is done. The script fills it in: what is done is kept in the reader's own browser. @param {number} all */
const meter = (all, name = '') =>
  `<div class="sw-meter" data-meter><div class="sw-meter-top"><label class="sw-meter-name${name ? '' : ' sw-sr'}" for="done"${name && ' data-next'}>${name || 'Lessons done'}</label><span class="sw-meter-says">0 of ${all} done</span></div><progress id="done" value="0" max="${all}">0 of ${all}</progress></div>`;
/** Passes the page on: copy the address, and two places. @param {string} title @param {string} path */
export const share = (title, path) => {
  const address = encodeURIComponent(`${site.origin}${path}`);
  const words = encodeURIComponent(title);
  return `<div class="sw-share sw-share-end"><span class="sw-share-label">Share</span><button class="sw-btn sw-btn-sm" type="button" data-copy="${esc(site.origin + path)}" hidden>${icon('link', 'sm')}<span>Copy the link</span></button><a class="sw-btn sw-btn-sm sw-btn-icon" href="https://x.com/intent/post?url=${address}&#38;text=${words}" aria-label="Share on X">${icon('brand-x', 'sm')}</a><a class="sw-btn sw-btn-sm sw-btn-icon" href="mailto:?subject=${words}&#38;body=${address}" aria-label="Send by mail">${icon('mail', 'sm')}</a></div>`;
};

/**
 * The lessons in their units. On the course's own page every one is open to see; beside a lesson
 * the units fold, and the one that holds this lesson is open.
 * @param {One} one @param {string} query @param {string} [current]
 */
function units({ work, sections = [] }, query, current) {
  const named = sections.some(({ name }) => name);
  const beside = current !== undefined;
  let from = 1;
  return `<ol class="sw-units">${sections
    .map(({ name, goal, opens, lessons }, i) => {
      const minutes = lessons.reduce((sum, lesson) => sum + lesson.minutes, 0);
      const size = opens
        ? `Opens on ${day(opens)}`
        : beside
          ? `0 of ${lessons.length} done`
          : [count(lessons.length, 'lesson'), long(minutes)].filter(Boolean).join(' · ');
      const title = `${esc(name ? `Unit ${i + 1}: ${name}` : 'Lessons')}<small${beside && !opens ? ' data-unit-done' : ''}>${size}</small>`;
      const rows = `<ol class="sw-lessons" data-from="${from}">${lessons
        .map(({ title: name, slug, kind, minutes: each }) => {
          const [word, drawing] = LESSON[kind] ?? LESSON.text;
          if (opens)
            return `<li><span data-locked><span><b>${esc(name)}</b><small>${sign(word, drawing)}${long(each)}</small></span>${sign(`Opens on ${day(opens)}`, 'lock')}</span></li>`;
          return `<li><a${beside ? ` class="sw-tip" data-sw-tip="${esc(name)}"` : ''} href="/courses/${work.slug}/${slug}/${query}" data-lesson="${slug}"${slug === current ? ' aria-current="page"' : ''}><span><b>${esc(name)}</b><small>${sign(word, drawing)}${long(each)}</small></span>${sign('Done', 'check', ' data-tick hidden')}</a></li>`;
        })
        .join('')}</ol>`;
      from += lessons.length;
      if (!named) return `<li class="sw-unit">${rows}</li>`;
      return beside
        ? `<li class="sw-unit"><details class="sw-unit-fold"${lessons.some(({ slug }) => slug === current) ? ' open' : ''}><summary class="sw-unit-name">${title}${icon('down')}</summary>${rows}</details></li>`
        : `<li class="sw-unit"><h3 class="sw-unit-name">${title}</h3>${goal ? `<p class="site-unit-goal">${esc(goal)}</p>` : ''}${rows}</li>`;
    })
    .join('')}</ol>`;
}

/** @param {'course' | 'project'} kind @param {Work} work @param {boolean} [side] */
export function workCard(kind, work, side = false) {
  const { base, icon: drawing } = KINDS[kind];
  const says =
    kind === 'course'
      ? [
          work.lessons ? count(work.lessons, 'lesson') : 'No lessons yet',
          long(work.minutes ?? 0),
          LEVEL[work.level ?? ''],
        ]
      : [STAGE[work.stage ?? ''], work.year, ...work.tags.slice(0, 2)];
  const named = work.image ? '' : poster(work.title);
  return `<li><a class="sw-card${side ? ' sw-card-side' : ''}" href="${base}${work.slug}/"><span class="sw-card-pic${work.image || named ? '' : ' sw-card-draw'}">${
    work.image
      ? picture(work.image, work.alt, ' loading="lazy"')
      : named || icon(work.tags.includes('Course') ? 'cap' : drawing, 'lg')
  }</span><span><span class="sw-card-name">${esc(work.title)}</span>${work.line && `<span class="sw-card-line">${esc(work.line)}</span>`}<span class="sw-card-notes">${says
    .filter(Boolean)
    .map((one) => `<span>${esc(one)}</span>`)
    .join('')}${marks(work, false)}</span></span></a></li>`;
}

/** @param {'course' | 'project'} kind @param {Work[]} given @param {All['course']} settings @param {All['site']} all @returns {Page} */
export function listPage(kind, given, settings, all) {
  const { base, name: usual } = KINDS[kind];
  const name = settings.title || usual;
  const line =
    settings.line || (site.sections.find(({ slug }) => `/${slug}/` === base)?.line ?? '');
  const works = ordered(given, settings.order);
  const grid = { grid: 'sw-grid-3', large: 'sw-grid-2', rows: 'sw-stack sw-stack-5' }[
    settings.shape
  ];
  const real = works.filter(({ sample }) => !sample);
  /** @type {[string, string][]} */
  const trail = [
    ['Home', '/'],
    [name, base],
  ];
  return {
    title: `${name}: ${site.author.name}`,
    description: short(
      `${line} ${works.map(({ title }) => title).join(', ')}. By ${site.author.name}.`,
    ),
    path: base,
    trail,
    index: real.length > 0,
    main: `<main class="sw-wrap" id="main"><header class="sw-hero"><div class="sw-hero-text">${crumbs(trail)}<h1 class="sw-hero-title">${esc(name)}</h1><p class="sw-hero-line">${esc(line)}</p></div></header><ul class="${grid} site-works" data-shape="${settings.shape}">${works.map((work) => workCard(kind, work, settings.shape === 'rows')).join('')}</ul>${advert('leaderboard', all, settings.ads, `${kind}s-foot`)}</main>`,
    data: [
      {
        '@type': 'ItemList',
        itemListElement: real.map((work, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: work.title,
          url: `${site.origin}${base}${work.slug}/`,
        })),
      },
    ],
  };
}

/** @param {One} one @param {string} query  the preview key goes with every link @param {All['course']} settings @param {All['site']} all @returns {Page} */
export function coursePage(one, query, settings, all) {
  const { work, draft, sections = [] } = one;
  const lessons = sections.flatMap((section) => section.lessons);
  /** What can be opened today. */
  const open = sections.flatMap((section) => (section.opens ? [] : section.lessons));
  const minutes = long(lessons.reduce((sum, lesson) => sum + lesson.minutes, 0));
  const path = `/courses/${work.slug}/`;
  /** @type {[string, string][]} */
  const trail = [
    ['Home', '/'],
    ['Courses', '/courses/'],
    [work.title, path],
  ];
  const level = settings.level ? LEVEL[work.level ?? ''] : undefined;
  /** @param {string} which */
  const many = (which) => lessons.filter(({ kind }) => kind === which).length;
  /** @param {number} n */
  const some = (n) => (n ? String(n) : undefined);
  const text = texted(work, { site: all, ads: settings.ads, place: 'course-text' });
  // A course that was planned says who it is for, and its outcomes start with a verb.
  const planned = work.who !== undefined;
  const learn = work.learn?.length
    ? `<section aria-labelledby="learn">${head('check', planned ? 'What you can do at the end' : 'What you will learn', 'learn')}<ul class="site-learn">${work.learn.map((words) => `<li>${icon('check')}<span>${esc(words)}</span></li>`).join('')}</ul></section>`
    : '';
  const words = [
    text && `<section class="sw-prose">${text}</section>`,
    (work.who || work.needs?.length) &&
      `<section class="sw-prose">${work.who ? `<h2>Who it is for</h2><p>${esc(work.who)}</p>` : ''}${work.needs?.length ? `<h2 id="need">What you need first</h2>${list(work.needs)}` : ''}</section>`,
  ];
  const pace = [work.hours && `${work.hours} h a week`, work.weeks && count(work.weeks, 'week')]
    .filter(Boolean)
    .join(', ');
  return {
    title: `${work.title}: a course by ${site.author.name}`,
    description: short(work.line || `${work.title}, a course by ${site.author.name}.`),
    path,
    trail,
    image: work.image,
    index: !draft && !work.sample,
    main: `<main id="main" data-course="${work.slug}"><header class="sw-ground sw-ground-grid sw-on-soft"><div class="sw-wrap sw-hero${work.image ? ' sw-hero-split' : ''}"><div class="sw-hero-text">${crumbs(trail)}<p class="sw-tags"><span class="sw-tag sw-tag-line">${icon('cap')}Course</span>${level ? `<span class="sw-tag sw-tag-line">${icon('gauge')}${level}</span>` : ''}${marks(work, draft)}</p><h1 class="sw-hero-title">${esc(work.title)}</h1>${work.line && `<p class="sw-hero-line">${esc(work.line)}</p>`}<p class="sw-byline"><span>${icon('list')}${count(lessons.length, 'lesson')}</span>${minutes && `<span>${icon('clock')}${minutes}</span>`}${open.length === lessons.length ? `<span>${icon('check')}Every lesson is open</span>` : ''}</p>${
      open[0]
        ? `<p class="sw-btns"><a class="sw-btn sw-btn-main" href="${path}${open[0].slug}/${query}" data-carry-on>${icon('start')}<span>Start with lesson 1</span></a>${work.needs?.length ? '<a class="sw-btn sw-btn-quiet" href="#need">What you need first</a>' : ''}</p>`
        : ''
    }</div>${work.image && `<div class="sw-hero-pic">${picture(work.image, work.alt)}</div>`}</div></header><div class="sw-split sw-course sw-section"><div class="sw-stack sw-stack-7">${learn}<section aria-labelledby="lessons">${head('list', 'Lessons', 'lessons', 'In this order. Each one starts where the last one stopped.')}${lessons.length ? units(one, query) : `<div class="sw-empty">${nil('determined')}<p class="sw-empty-title">The lessons are being written</p><p class="sw-empty-line">They will stand here, in order.</p></div>`}</section>${advert('feed', all, settings.ads, 'course-list')}${words.filter(Boolean).join('')}${settings.share ? share(work.title, path) : ''}${advert('article', all, settings.ads, 'course-text')}</div><aside class="sw-rail" aria-label="About the course"><div class="sw-rail sw-rail-stick">${open.length && settings.progress ? `<section class="sw-widget" data-place hidden><h2 class="sw-widget-title">${icon('check')}Your place</h2>${meter(open.length, 'Lesson 1 is next')}<p class="sw-small">Kept in this browser only.</p></section>` : ''}<section class="sw-widget"><h2 class="sw-widget-title">${icon('cap')}The course</h2>${facts(
      [
        ['Level', level],
        ['Lessons', String(lessons.length)],
        ['Videos', some(many('video'))],
        ['Articles', some(many('text'))],
        ['Things to do', some(many('task'))],
        ['Rounds of questions', some(many('quiz'))],
        ['Running time', minutes],
        ['At your own pace', pace || undefined],
        ['Price', 'Free'],
        ['Last changed', day(work.updatedAt)],
      ],
    )}</section>${work.tags.length ? `<p class="sw-tags">${work.tags.map((tag) => `<span class="sw-tag">${esc(tag)}</span>`).join('')}</p>` : ''}${advert('rectangle', all, settings.ads, 'course-side')}</div></aside></div></main>`,
    data: [
      {
        '@type': 'Course',
        name: work.title,
        description: work.line || work.title,
        url: `${site.origin}${path}`,
        inLanguage: site.language,
        isAccessibleForFree: true,
        provider: { '@type': 'Person', name: site.author.name, url: `${site.origin}/` },
        ...(work.image && { image: work.image }),
        ...(work.learn?.length && { teaches: work.learn }),
        ...(work.needs?.length && { coursePrerequisites: work.needs }),
        ...(work.who && { audience: { '@type': 'Audience', audienceType: work.who } }),
      },
      ...asked(work),
    ],
  };
}

/** The lesson's video. @param {Lesson} lesson @param {Work} work */
function player(lesson, work) {
  const youtube = /[?&]v=([\w-]{11})$/.exec(lesson.video)?.[1];
  if (!youtube && !PICTURE.test(lesson.video)) return '';
  // YouTube's still is of this video; the course's picture is only of the course.
  return screen({ ...lesson, youtube: youtube ?? '', image: youtube ? '' : work.image });
}

/** @param {One & { lesson: Lesson }} one @param {string} query @param {All['course']} settings @param {All['site']} all @returns {Page} */
export function lessonPage(one, query, settings, all) {
  const { work, draft, sections = [], lesson } = one;
  const lessons = sections.flatMap((section) => section.lessons);
  const at = lessons.findIndex(({ slug }) => slug === lesson.slug);
  const course = `/courses/${work.slug}/`;
  const path = `${course}${lesson.slug}/`;
  const [word, drawing] = LESSON[lesson.kind] ?? LESSON.text;
  const unit = sections.findIndex((section) => section.lessons.includes(lessons[at]));
  const closed = new Set(sections.flatMap((section) => (section.opens ? section.lessons : [])));
  /** @type {[string, string][]} */
  const trail = [
    ['Home', '/'],
    ['Courses', '/courses/'],
    [work.title, course + query],
    [`Lesson ${at + 1} of ${lessons.length}`, path],
  ];
  /** @param {number} n @param {'prev' | 'next'} rel */
  const beside = (n, rel) =>
    lessons[n] && !closed.has(lessons[n])
      ? `<a href="${course}${lessons[n].slug}/${query}" rel="${rel}"><small>Lesson ${n + 1}</small><b>${esc(lessons[n].title)}</b></a>`
      : '';
  const marked = marks(work, draft);
  const next = closed.has(lessons[at + 1]) ? undefined : lessons[at + 1];
  const youtube = /[?&]v=([\w-]{11})$/.exec(lesson.video)?.[1];
  const chapters = lesson.chapters ?? [];
  const length = long(lesson.minutes);
  const where = { site: all, ads: settings.ads, place: 'lesson-text' };
  const text = texted(lesson, where);
  /** What each part is; nothing where the lesson has none. @type {Record<string, () => string>} */
  const parts = {
    watch: () => player(lesson, work),
    read: () =>
      text &&
      `<div class="sw-prose">${withAdvert(text, advert('article', all, settings.ads, 'lesson-text'))}</div>`,
    try: () => tryIt(lesson.task, (blocks) => texted({ words: '', blocks }, where)),
    check: () => quiz(lesson.questions),
    files: () => fileList(lesson.files),
  };
  const goal = lesson.goal ? `After this lesson you can ${asPart(lesson.goal)}.` : '';
  // What goes with the lesson. Each stands there only when there is something in it.
  const side = [
    chapters.length &&
      `<section class="sw-widget" aria-labelledby="h-chapters"><h2 class="sw-widget-title" id="h-chapters">${icon('play')}In this video</h2>${chapterList(chapters, path, youtube ?? 'file')}</section>`,
    `<section class="sw-widget" aria-labelledby="h-lesson"><h2 class="sw-widget-title" id="h-lesson">${icon(drawing)}This lesson</h2>${facts(
      [
        ['Kind', word],
        ['Time', length],
        ['Video', lesson.seconds ? clock(lesson.seconds) : undefined],
        ['Sharpness', lesson.quality],
        ['Unit', sections[unit]?.name],
        ['Level', settings.level ? LEVEL[work.level ?? ''] : undefined],
        ['Last changed', day(lesson.updatedAt)],
      ],
    )}</section>`,
    next &&
      `<section class="sw-widget" aria-labelledby="h-next"><h2 class="sw-widget-title" id="h-next">${icon('right')}Up next</h2><ul class="sw-rows sw-rows-tight"><li><a class="sw-row" href="${course}${next.slug}/${query}"><span class="sw-tile sw-tile-sm">${icon((LESSON[next.kind] ?? LESSON.text)[1])}</span><span class="sw-row-text"><span class="sw-row-name">${esc(next.title)}</span><span class="sw-row-line">${[`Lesson ${at + 2}`, long(next.minutes)].filter(Boolean).join(', ')}</span></span></a></li></ul></section>`,
    `<section class="sw-widget" aria-labelledby="h-stuck"><h2 class="sw-widget-title" id="h-stuck">${icon('help')}Stuck?</h2><p>Say where, and I will make the lesson clearer.</p><a class="sw-btn sw-btn-sm" href="/contact/">${icon('mail', 'sm')}Ask me</a></section>`,
    advert('halfpage', all, settings.ads, 'lesson-side'),
  ];
  return {
    title: `${lesson.title}: ${work.title}`,
    description: short(
      `${goal && `${goal} `}Lesson ${at + 1} of ${lessons.length} in ${work.title}, a course by ${site.author.name}. ${work.line}`,
    ),
    path,
    trail,
    image: work.image,
    index: !draft && !work.sample,
    wide: true,
    ruled: true,
    main: `<div class="sw-lesson site-lesson" data-course="${work.slug}" data-at="${lesson.slug}"><main id="main" class="sw-lesson-main"><div class="sw-topline">${crumbs(trail)}<p class="sw-lesson-jump"><a class="sw-link-more" href="#lessons">${icon('list')}All lessons</a></p></div><div class="sw-stack sw-stack-2">${marked && `<p class="sw-tags">${marked}</p>`}<h1 class="sw-h1">${esc(lesson.title)}</h1><p class="sw-byline"><span>${sign(word, drawing)}${length || word}</span>${sections[unit]?.name ? `<span>${icon('layers')}Unit ${unit + 1}</span>` : ''}</p>${goal && `<div class="site-goal"><p>${esc(goal)}</p>${lesson.serves?.length ? `<small>${icon('cap', 'sm')}${esc(`On the way to: ${lesson.serves.join('; ')}`)}</small>` : ''}</div>`}</div>${inOrder(
      lesson,
    )
      .map((part) => parts[part]?.() ?? '')
      .join(
        '',
      )}<p class="sw-btns" data-finish hidden><button class="sw-btn" type="button" aria-pressed="false">${icon('check', 'sm')}<span>Mark as done</span></button></p><div class="sw-empty" data-all-done role="status" hidden>${nil('party')}<p class="sw-empty-title">That was the whole course</p><p class="sw-empty-line">Every lesson is done. Build something with it before you forget how.</p><p class="sw-btns"><a class="sw-btn" href="/courses/">${icon('cap', 'sm')}All courses</a></p></div><div data-useful></div><nav class="sw-pager" aria-label="Lessons before and after">${beside(at - 1, 'prev')}${beside(at + 1, 'next')}</nav>${advert('leaderboard', all, settings.ads, 'lesson-foot')}</main><aside class="site-lesson-more" aria-label="Beside the lesson"><div class="sw-rail">${side.filter(Boolean).join('')}</div></aside><div class="site-lesson-side"><nav class="sw-lesson-list" id="lessons" aria-label="Lessons in this course"><div class="sw-lesson-of"><small>Course</small><b><a href="${course}${query}">${esc(work.title)}</a></b>${settings.progress ? meter(lessons.length - closed.size) : ''}</div>${units(one, query, lesson.slug)}</nav></div></div>`,
    data: [
      {
        '@type': 'LearningResource',
        name: lesson.title,
        url: `${site.origin}${path}`,
        inLanguage: site.language,
        learningResourceType: word,
        ...(lesson.goal && { teaches: lesson.goal }),
        ...(lesson.minutes && { timeRequired: `PT${lesson.minutes}M` }),
        isAccessibleForFree: true,
        isPartOf: { '@type': 'Course', name: work.title, url: `${site.origin}${course}` },
      },
      ...asked(lesson),
    ],
  };
}

/** @param {One} one @param {All['project']} settings @param {All['site']} all @returns {Page} */
export function projectPage({ work, draft }, settings, all) {
  const path = `/projects/${work.slug}/`;
  /** @type {[string, string][]} */
  const trail = [
    ['Home', '/'],
    ['Projects', '/projects/'],
    [work.title, path],
  ];
  const text = texted(work, { site: all, ads: settings.ads, place: 'project-text' });
  const links = (work.links ?? []).filter(({ address }) => safe(address));
  const about = [
    marks(work, draft),
    ...work.tags.map((tag) => `<span class="sw-tag">${esc(tag)}</span>`),
  ];
  return {
    title: `${work.title}: a project by ${site.author.name}`,
    description: short(work.line || `${work.title}, a project by ${site.author.name}.`),
    path,
    trail,
    image: work.image,
    index: !draft && !work.sample,
    main: `<main id="main" class="sw-split sw-section"><article class="sw-stack sw-stack-7"><header class="sw-stack sw-stack-3">${crumbs(trail)}<h1 class="sw-h1">${esc(work.title)}</h1>${work.line && `<p class="sw-lead">${esc(work.line)}</p>`}${
      links.length
        ? `<p class="sw-btns">${links
            .map(
              ({ name, address }, i) =>
                `<a class="sw-btn${i ? '' : ' sw-btn-main'}" href="${esc(address)}">${icon(/^https:\/\/github\.com\//.test(address) ? 'brand-github' : 'external', 'sm')}${esc(name)}</a>`,
            )
            .join('')}</p>`
        : ''
    }${about.some(Boolean) ? `<p class="sw-tags">${about.join('')}</p>` : ''}</header>${work.image && `<div class="sw-card-pic">${picture(work.image, work.alt)}</div>`}${text && `<div class="sw-prose">${withAdvert(text, advert('article', all, settings.ads, 'project-text'))}</div>`}<div data-useful></div>${settings.share ? share(work.title, path) : ''}${advert('feed', all, settings.ads, 'project-list')}</article><aside class="sw-rail" aria-label="About the project"><div class="sw-rail sw-rail-stick"><section class="sw-widget"${settings.facts ? '' : ' hidden'}><h2 class="sw-widget-title">${icon('box')}The project</h2>${facts(
      [
        ['How far', STAGE[work.stage ?? '']],
        ['When', work.year],
        ['Made by', site.author.name],
        ['My part', work.role],
        ['Built with', work.built?.join(', ')],
        ...(settings.repo && work.repo
          ? /** @type {[string, string | undefined][]} */ ([
              ['Language', work.repo.language],
              ['Stars', work.repo.stars ? String(work.repo.stars) : ''],
              ['Licence', work.repo.licence],
              ['Last push', work.repo.pushed ? day(work.repo.pushed) : ''],
            ])
          : []),
        ['Last changed', day(work.updatedAt)],
      ],
    )}</section>${advert('rectangle', all, settings.ads, 'project-side')}</div></aside></main>`,
    data: [
      {
        '@type': 'CreativeWork',
        name: work.title,
        description: work.line || work.title,
        url: `${site.origin}${path}`,
        dateModified: work.updatedAt,
        creator: { '@type': 'Person', name: site.author.name, url: `${site.origin}/` },
        ...(links.length && { sameAs: links.map(({ address }) => address) }),
        ...(work.image && { image: work.image }),
      },
      ...asked(work),
    ],
  };
}

// ---- the page round it ---------------------------------------------------------------------

/** @param {string} shell  the built /shell/ @param {Page} page @param {boolean} live */
export function fill(shell, page, live) {
  const url = `${site.origin}${page.path}`;
  const graph = [
    {
      '@type': 'BreadcrumbList',
      itemListElement: page.trail.map(([name, path], i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name,
        item: `${site.origin}${path.split('?')[0]}`,
      })),
    },
    ...(page.data ?? []),
  ];
  const data = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(
    /</g,
    '\\u003c',
  );
  /** @type {[RegExp, string][]} */
  const changes = [
    [/<title>[^<]*<\/title>/, `<title>${esc(page.title)}</title>`],
    ...[
      ['name="description"', page.description],
      [
        'name="robots"',
        live && page.index ? 'index, follow, max-image-preview:large' : 'noindex, nofollow',
      ],
      ['property="og:title"', page.title],
      ['property="og:description"', page.description],
      ['property="og:url"', url],
    ].map(
      ([which, value]) =>
        /** @type {[RegExp, string]} */ ([
          new RegExp(`<meta ${which} content="[^"]*">`),
          `<meta ${which} content="${esc(value)}">`,
        ]),
    ),
    [/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`],
    [/<\/head>/, `<script type="application/ld+json">${data}</script></head>`],
    // With the page's own script, which the build put inside.
    [
      /<main[\s\S]*<\/main>/,
      letters(page.main, shell) +
        (/<main[\s\S]*?(<script[^>]* src="[^"]*"><\/script>)/.exec(shell)?.[1] ?? ''),
    ],
  ];
  // The picture of this one, and not the size of the site's own.
  if (page.image)
    changes.push(
      [
        /<meta property="og:image" content="[^"]*">/,
        `<meta property="og:image" content="${esc(page.image)}">`,
      ],
      [/<meta property="og:image:width"[^>]*>/, ''],
      [/<meta property="og:image:height"[^>]*>/, ''],
      [/<meta property="og:image:alt"[^>]*>/, ''],
    );
  // The bar moves out to the same edges as the list beside a lesson.
  const body = ['site', page.wide && 'sw-wrap-wide', page.ruled && 'site-ruled'].filter(Boolean);
  if (body.length > 1) changes.push([/<body class="site">/, `<body class="${body.join(' ')}">`]);
  let html = shell;
  for (const [what, by] of changes) {
    if (!what.test(html)) throw new Error(`the shell has no ${what}`);
    // A function, so that a "$" in the text is only a "$".
    html = html.replace(what, () => by);
  }
  // The bar says which place this is, in its row and in its menu on a phone.
  const section = `/${page.path.split('/')[1]}/`;
  return letIn(html).replaceAll(
    ` data-bar-place="${section}"`,
    ` data-bar-place="${section}" aria-current="true"`,
  );
}

const PATH =
  /^\/(courses|projects|videos|travel|answers)\/(?:([a-z0-9-]{1,120})(?:\/([a-z0-9-]{1,120}))?\/?)?$/;
/** @type {Record<string, 'course' | 'project' | 'video' | 'trip' | 'answer'>} */
const KIND = {
  courses: 'course',
  projects: 'project',
  videos: 'video',
  travel: 'trip',
  answers: 'answer',
};

/**
 * What is at this address: a page, or null when nothing published is (it may be an old address).
 * @param {URL} url
 * @param {{ HOME: string, WORKS?: { fetch: (address: string) => Promise<Response> },
 *   ASSETS: { fetch: (request: Request) => Promise<Response> } }} env
 * @returns {Promise<Response | null>}
 */
export async function works(url, env) {
  const [, section, slug, lesson] = PATH.exec(url.pathname) ?? [];
  const kind = KIND[section ?? ''];
  if (!kind || (kind !== 'course' && lesson)) return null;
  if (!env.WORKS && kind !== 'video') return null;
  const key = url.searchParams.get('key');
  const query = key && /^[a-z0-9]{24}$/.test(key) ? `?key=${key}` : '';
  /** @param {string} path */
  const ask = (path) =>
    env.WORKS?.fetch(`https://library.imswarnil.com/works/${path}`).catch(() => null) ?? null;
  const [found, others, set] = await Promise.all([
    ask(`${[kind, slug, lesson].filter(Boolean).join('/')}${slug ? query : ''}`),
    (kind === 'video' || kind === 'answer') && slug ? ask(kind) : null,
    ask('settings'),
  ]);
  const all = settled('site', set?.status === 200 ? (await set.json())?.settings?.site : null);

  /** @type {any} */
  let answer = found?.status === 200 ? await found.json() : null;
  /** The other videos, for what to watch next. @type {any[]} */
  let beside = [];
  if (kind === 'video') {
    const list = slug ? (others?.status === 200 ? await others.json() : null) : answer;
    beside = withFirst(list?.works);
    if (!slug) answer = { ...answer, works: beside };
    else if (!answer) {
      const work = FIRST.find((one) => one.slug === slug);
      const now = beside.find(({ youtube }) => youtube === work?.youtube);
      // In the console under a name of its own: that is its page now.
      if (now && now.slug !== slug)
        return new Response(null, { status: 302, headers: { location: `/videos/${now.slug}/` } });
      if (work) answer = { work, draft: false };
    }
  }
  if (kind === 'answer' && slug)
    beside = others?.status === 200 ? ((await others.json())?.works ?? []) : [];
  if (!answer) {
    // The page of the whole section says "coming soon" by itself. An old address goes to the blog,
    // and for good: only when it is certain that nothing is here.
    // The console says so with the word null: a 404 without it is a Worker that does not know the
    // library's name, and must not send a course away for good.
    if (!slug || (found?.status === 404 && (await found.text()) === 'null')) return null;
    if (kind === 'video' && !env.WORKS) return null;
    return new Response('This page is not answering just now. Please try again in a minute.', {
      status: 503,
      headers: { 'retry-after': '60', 'cache-control': 'no-store' },
    });
  }
  if (!slug && !answer.works?.length) return null;
  if (!url.pathname.endsWith('/'))
    return new Response(null, { status: 308, headers: { location: `${url.pathname}/${query}` } });

  /** @returns {Page} */
  const make = () => {
    if (kind === 'video') {
      const settings = settled('video', answer.settings);
      return slug
        ? videoPage(answer, beside, settings, all)
        : videosPage(answer.works, settings, all);
    }
    if (kind === 'trip') {
      const settings = settled('trip', answer.settings);
      return slug
        ? tripPage(answer, settings, all)
        : collectionList('trip', answer.works, settings, all);
    }
    if (kind === 'answer') {
      const settings = settled('answer', answer.settings);
      return slug
        ? answerPage(answer, beside, settings, all)
        : collectionList('answer', answer.works, settings, all);
    }
    if (kind === 'project') {
      const settings = settled('project', answer.settings);
      return slug
        ? projectPage(answer, settings, all)
        : listPage('project', answer.works, { ...settled('course', null), ...settings }, all);
    }
    const settings = settled('course', answer.settings);
    if (!slug) return listPage('course', answer.works, settings, all);
    return answer.lesson
      ? lessonPage(answer, query, settings, all)
      : coursePage(answer, query, settings, all);
  };
  const page = make();
  const shell = await env.ASSETS.fetch(new Request(new URL('/shell/', env.HOME)));
  if (!shell.ok) return null;
  const headers = new Headers(shell.headers);
  for (const name of ['etag', 'last-modified', 'content-length']) headers.delete(name);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', query ? 'no-store' : 'public, max-age=0, must-revalidate');
  if (query) headers.set('referrer-policy', 'no-referrer');
  return new Response(fill(await shell.text(), page, env.HOME === site.origin), { headers });
}

/** Everything that is published and real, for search engines. @param {Parameters<typeof works>[1]} env */
export async function worksSitemap(env) {
  /** @param {string} path */
  const ask = async (path) => {
    const found = await env.WORKS?.fetch(`https://library.imswarnil.com/works/${path}`);
    return found?.status === 200 ? found.json() : null;
  };
  /** @type {[string, string][]} */
  const pages = [];
  for (const kind of /** @type {const} */ (['course', 'project', 'trip', 'answer'])) {
    const { base } = kind === 'trip' || kind === 'answer' ? COLLECTIONS[kind] : KINDS[kind];
    /** @type {Work[]} */
    const real = ((await ask(kind))?.works ?? []).filter((/** @type {Work} */ w) => !w.sample);
    if (real.length) pages.push([base, '']);
    for (const work of real) {
      pages.push([`${base}${work.slug}/`, work.updatedAt]);
      if (kind === 'course')
        for (const { opens, lessons } of (await ask(`course/${work.slug}`))?.sections ?? [])
          for (const { slug } of opens ? [] : lessons)
            pages.push([`${base}${work.slug}/${slug}/`, '']);
    }
  }
  for (const one of withFirst((await ask('video'))?.works).filter(({ sample }) => !sample))
    pages.push([`/videos/${one.slug}/`, one.updatedAt]);
  const lines = pages.map(
    ([path, day]) =>
      `<url><loc>${site.origin}${path}</loc>${day && `<lastmod>${day.slice(0, 10)}</lastmod>`}</url>`,
  );
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${lines.join('')}</urlset>\n`,
    { headers: { 'content-type': 'application/xml', 'cache-control': 'public, max-age=3600' } },
  );
}
