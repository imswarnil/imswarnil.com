/**
 * Travel and Answers: two collections of the console, each with a page of its own shape. A trip is its way on a
 * map and its days in order. An answer is one question, said shortly, then in full. Both come from the same
 * place as courses and projects (works.js), which also puts them into the empty page.
 */
import site from '../apps/web/site.json' with { type: 'json' };
import { advert } from './adverts.js';
import { poster } from './poster.js';
import { ordered } from './settings.js';
import { chapterList, screen } from './videos.js';
import {
  count,
  crumbs,
  day,
  esc,
  facts,
  head,
  icon,
  marks,
  share,
  short,
  texted,
  withAdvert,
} from './works.js';

/** @typedef {import('./settings.js').All} All */
/** @typedef {import('./works.js').Page} Page */
/** @typedef {{ title: string, slug: string, line: string, image: string, alt: string, tags: string[], words: string,
 *   blocks?: unknown[], sample: boolean, at?: string, updatedAt: string }} Base */
/** @typedef {{ name: string, country: string, day: string, line: string, image: string }} Stop */
/** @typedef {{ box: number[], land: { code: string, path: string }[], line: string, size: number, dot: number,
 *   points: { x: number, y: number, name: string, label: { x: number, y: number, side: string } | null }[] }} Way */
/** @typedef {Base & { began: string, ended: string, how: string, company: string, spent: string, tips: string[],
 *   stops: Stop[], map?: Way | null }} Trip */
/** @typedef {Base & { brief: string, topic: string, video: string, second: number,
 *   links: { name: string, address: string }[] }} Answer */

export const COLLECTIONS = /** @type {const} */ ({
  trip: { base: '/travel/', name: 'Travel', line: 'Where I went, by day and on the map.' },
  answer: { base: '/answers/', name: 'Answers', line: 'One question, one straight answer.' },
});
/** @type {Record<string, string>} */
const HOW = { train: 'By train', plane: 'By plane', bus: 'By bus', car: 'By car', foot: 'On foot', bike: 'By bike', boat: 'By boat' }; // prettier-ignore
const NAMES = new Intl.DisplayNames(['en'], { type: 'region' });
/** @param {string} code */
const country = (code) => (/^[A-Z]{2}$/.test(code) ? (NAMES.of(code) ?? '') : '');
/** @param {(string | undefined)[]} list */
const each = (list) => [...new Set(list.filter(Boolean))];

/** "2 to 5 Oct 2026". @param {string} began @param {string} ended */
export const between = (began, ended) => {
  if (!began) return '';
  if (!ended || ended === began) return day(began);
  const [a, b] = [began, ended].map((one) => day(one).split(' '));
  const same = a[2] === b[2] ? (a[1] === b[1] ? 2 : 1) : 0;
  return `${a.slice(0, 3 - same).join(' ')} to ${b.join(' ')}`;
};
/** @param {Trip} trip */
const long = ({ began, ended }) =>
  began ? count(Math.round((Date.parse(ended || began) - Date.parse(began)) / 86_400_000) + 1, 'day') : ''; // prettier-ignore

/** Only numbers and the letters of a path: what the console drew, and nothing else. @param {string} path */
const clean = (path) => String(path).replace(/[^MLQZmlqz\d\s.,-]/g, '');
const n = (/** @type {unknown} */ value) => Number(value) || 0;

/** @param {Trip} trip */
function way({ map, stops }) {
  if (!map?.points?.length || map.box?.length !== 4) return '';
  const been = new Set(stops.map((one) => one.country));
  const names = each(map.points.map(({ name }) => name));
  return `<figure class="site-way"><svg viewBox="${map.box.map(n).join(' ')}" role="img" aria-label="Map: ${esc(names.join(', then '))}">${map.land
    .map(({ code, path }) => `<path class="site-land${been.has(code) ? ' site-been' : ''}" d="${clean(path)}"/>`)
    .join('')}<path class="site-way-line" d="${clean(map.line)}"/>${map.points
    .map(({ x, y }) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(map.dot)}"/>`)
    .join('')}${map.points
    .map(({ name, label }) =>
      label
        ? `<text x="${n(label.x)}" y="${n(label.y)}" font-size="${n(map.size)}" text-anchor="${label.side === 'end' ? 'end' : label.side === 'middle' ? 'middle' : 'start'}">${esc(name)}</text>`
        : '',
    )
    .join('')}</svg></figure>`; // prettier-ignore
}

/** @param {Stop[]} stops */
const days = (stops) =>
  `<ol class="sw-timeline">${stops
    .map(({ name, country: code, day: at, line, image }) => {
      const more = [line && `<p>${esc(line)}</p>`, image && `<img src="${esc(image)}" alt="" loading="lazy" decoding="async">`].filter(Boolean); // prettier-ignore
      return `<li><div class="sw-timeline-row"><span class="sw-timeline-when">${at ? `<time datetime="${esc(at)}">${day(at)}</time>` : ''}</span><span class="sw-timeline-mark">${icon('pin')}</span><div class="sw-timeline-head"><h3 class="sw-timeline-name">${esc(name)}</h3>${country(code) && `<span class="sw-timeline-at">${esc(country(code))}</span>`}</div></div>${more.length ? `<div class="sw-timeline-more">${more.join('')}</div>` : ''}</li>`;
    })
    .join('')}</ol>`;

/** @param {Trip} trip @param {boolean} [side] */
export function tripCard(trip, side = false) {
  const notes = [between(trip.began, trip.ended), trip.stops.length && count(new Set(trip.stops.map(({ name }) => name)).size, 'place'), HOW[trip.how]]; // prettier-ignore
  return `<li><a class="sw-card${side ? ' sw-card-side' : ''}" href="/travel/${trip.slug}/"><span class="sw-card-pic">${
    trip.image
      ? `<img src="${esc(trip.image)}" alt="${esc(trip.alt)}" loading="lazy" decoding="async">`
      : poster(trip.title)
  }</span><span><span class="sw-card-name">${esc(trip.title)}</span>${trip.line && `<span class="sw-card-line">${esc(trip.line)}</span>`}<span class="sw-card-notes">${notes
    .filter(Boolean)
    .map((one) => `<span>${esc(one)}</span>`)
    .join('')}${marks(trip, false)}</span></span></a></li>`;
}
/** @param {Answer} answer @param {boolean} [topic]  not under a heading that says it already */
export const answerItem = (answer, topic = true) =>
  `<li><a class="sw-qa-item" href="/answers/${answer.slug}/"><span class="sw-qa-mark" aria-hidden="true">Q</span><span class="sw-qa-q">${esc(answer.title)}</span>${answer.brief && `<span class="sw-qa-short">${esc(answer.brief)}</span>`}<span class="sw-qa-notes">${topic && answer.topic ? `<span>${esc(answer.topic)}</span>` : ''}${marks(answer, false)}</span></a></li>`;

/** @param {'trip' | 'answer'} kind @param {any[]} given @param {All['trip'] | All['answer']} settings @param {All['site']} all @returns {Page} */
export function collectionList(kind, given, settings, all) {
  const { base, name: usual, line: says } = COLLECTIONS[kind];
  const name = settings.title || usual;
  const line = settings.line || says;
  // A trip belongs to the day it began, not to the day it was written down.
  const works = ordered(
    kind === 'trip' ? given.map((one) => ({ ...one, at: one.began || one.at })) : given,
    settings.order,
  );
  const real = works.filter(({ sample }) => !sample);
  /** @type {[string, string][]} */
  const trail = [
    ['Home', '/'],
    [name, base],
  ];
  const been = kind === 'trip' ? each(works.flatMap(({ stops }) => stops.map((/** @type {Stop} */ one) => country(one.country)))) : []; // prettier-ignore
  const topics = kind === 'answer' ? each(works.map(({ topic }) => topic)) : [];
  const cols = `sw-qa-cols${settings.shape === 'rows' ? ' site-qa-rows' : ''}`;
  /** @param {any[]} list */
  const asked = (list) =>
    `<ul class="${cols}">${list.map((one) => answerItem(one, topics.length < 2)).join('')}</ul>`;
  const grid = { grid: 'sw-grid-3', large: 'sw-grid-2', rows: 'sw-stack sw-stack-5' }[settings.shape] ?? 'sw-grid-3'; // prettier-ignore
  const inside =
    kind === 'trip'
      ? `<ul class="${grid} site-works">${works.map((one) => tripCard(one, settings.shape === 'rows')).join('')}</ul>`
      : topics.length > 1
        ? [...topics, '']
            .map((topic, i) => {
              const some = works.filter((one) => one.topic === topic);
              return some.length
                ? `<section class="sw-section" aria-labelledby="t-${i}">${head('ask', topic || 'Everything else', `t-${i}`)}${asked(some)}</section>`
                : '';
            })
            .join('')
        : `<div class="site-works">${asked(works)}</div>`;
  return {
    title: `${name}: ${site.author.name}`,
    description: short(`${line} ${works.map(({ title }) => title).join(', ')}. By ${site.author.name}.`), // prettier-ignore
    path: base,
    trail,
    index: real.length > 0,
    main: `<main class="sw-wrap" id="main"><header class="sw-hero"><div class="sw-hero-text">${crumbs(trail)}<h1 class="sw-hero-title">${esc(name)}</h1><p class="sw-hero-line">${esc(line)}</p>${been.length ? `<p class="sw-tags">${been.map((one) => `<span class="sw-tag">${icon('pin')}${esc(one)}</span>`).join('')}</p>` : ''}</div></header>${inside}${kind === 'answer' ? askBox(/** @type {All['answer']} */ (settings)) : ''}<p class="site-works"><a class="sw-link-more" href="${site.blog}${base.slice(1)}">${kind === 'trip' ? 'Older travel posts on the blog' : 'Older answers on the blog'}${icon('right', 'sm')}</a></p>${advert('leaderboard', all, settings.ads, `${kind}s-foot`)}</main>`,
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

/** @param {All['answer']} settings */
const askBox = (settings) =>
  settings.asking
    ? `<section class="sw-cta sw-cta-ruled" aria-labelledby="h-ask"><span class="sw-tile sw-tile-lg">${icon('ask', 'lg')}</span><h2 class="sw-cta-title" id="h-ask">${esc(settings.askTitle || 'Yours is not here?')}</h2><p class="sw-cta-line">${esc(settings.askLine || 'Ask it. I read everything, and the good ones get a page.')}</p><p class="sw-btns"><a class="sw-btn sw-btn-main" href="/contact/">${icon('mail', 'sm')}Ask me</a></p></section>`
    : '';

/** @param {{ work: Trip, draft: boolean }} one @param {All['trip']} settings @param {All['site']} all @returns {Page} */
export function tripPage({ work, draft }, settings, all) {
  const path = `/travel/${work.slug}/`;
  /** @type {[string, string][]} */
  const trail = [
    ['Home', '/'],
    [settings.title || 'Travel', '/travel/'],
    [work.title, path],
  ];
  const { stops } = work;
  const middle = Math.ceil(stops.length / 2);
  // An advert the owner put in the text stands there; then no other one is added to the page's middle.
  const text = texted(work, { site: all, ads: settings.ads, place: 'trip-text' });
  const midway =
    stops.length > 3 && !text.includes(' data-sw-ad="')
      ? advert('article', all, settings.ads, 'trip-text')
      : '';
  const route = stops.length
    ? `<section class="sw-stack sw-stack-4" aria-labelledby="h-days">${head('pin', 'The way', 'h-days')}${midway ? days(stops.slice(0, middle)) + midway + days(stops.slice(middle)) : days(stops)}</section>`
    : '';
  const tips = work.tips.length
    ? `<section class="sw-stack sw-stack-4" aria-labelledby="h-tips">${head('info', 'Good to know', 'h-tips')}<div class="sw-prose"><ul>${work.tips.map((one) => `<li>${esc(one)}</li>`).join('')}</ul></div></section>`
    : '';
  const countries = each(stops.map((one) => country(one.country)));
  const about = [marks(work, draft), ...work.tags.map((tag) => `<span class="sw-tag">${esc(tag)}</span>`)]; // prettier-ignore
  return {
    title: `${work.title}: a trip by ${site.author.name}`,
    description: short(work.line || `${work.title}. ${each(stops.map(({ name }) => name)).join(', ')}.`), // prettier-ignore
    path,
    trail,
    image: work.image,
    index: !draft && !work.sample,
    main: `<main id="main" class="sw-split sw-section"><article class="sw-stack sw-stack-7"><header class="sw-stack sw-stack-3">${crumbs(trail)}<h1 class="sw-h1">${esc(work.title)}</h1>${work.line && `<p class="sw-lead">${esc(work.line)}</p>`}${about.some(Boolean) ? `<p class="sw-tags">${about.join('')}</p>` : ''}</header>${work.image && `<div class="sw-card-pic"><img src="${esc(work.image)}" alt="${esc(work.alt)}" decoding="async"></div>`}${settings.map ? way(work) : ''}${text && `<div class="sw-prose">${route ? text : withAdvert(text, advert('article', all, settings.ads, 'trip-text'))}</div>`}${route}${tips}<div data-useful></div>${settings.share ? share(work.title, path) : ''}${advert('leaderboard', all, settings.ads, 'trip-foot')}</article><aside class="sw-rail" aria-label="About the trip"><div class="sw-rail sw-rail-stick"><section class="sw-widget"><h2 class="sw-widget-title">${icon('plane')}The trip</h2>${facts(
      [
        ['When', between(work.began, work.ended)],
        ['How long', long(work)],
        [countries.length === 1 ? 'Country' : 'Countries', countries.join(', ')],
        ['How', HOW[work.how]],
        ['With', work.company],
        ['Spent', settings.spent ? work.spent : ''],
      ],
    )}</section>${advert('rectangle', all, settings.ads, 'trip-side')}</div></aside></main>`,
    data: [
      {
        '@type': 'Article',
        headline: work.title,
        description: work.line || work.title,
        url: `${site.origin}${path}`,
        datePublished: work.at ?? work.updatedAt,
        dateModified: work.updatedAt,
        author: { '@type': 'Person', name: site.author.name, url: `${site.origin}/` },
        ...(work.image && { image: work.image }),
        ...(stops.length && {
          about: each(stops.map(({ name }) => name)).map((name) => ({ '@type': 'Place', name })),
        }),
      },
    ],
  };
}

const ID = /(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/;
/**
 * @param {{ work: Answer, draft: boolean }} one @param {Answer[]} others
 * @param {All['answer']} settings @param {All['site']} all @returns {Page}
 */
export function answerPage({ work, draft }, others, settings, all) {
  const path = `/answers/${work.slug}/`;
  /** @type {[string, string][]} */
  const trail = [
    ['Home', '/'],
    [settings.title || 'Answers', '/answers/'],
    [work.title, path],
  ];
  const youtube = ID.exec(work.video)?.[1];
  const video = work.video
    ? `<section class="sw-stack sw-stack-3" aria-label="The answer as a video">${screen({ title: work.title, video: work.video, image: '', youtube })}${youtube && work.second ? chapterList([{ at: work.second, name: 'The answer starts here' }], `https://youtu.be/${youtube}`, youtube) : ''}</section>`
    : '';
  // The ones about the same come first.
  const rest = others
    .filter(({ slug }) => slug !== work.slug)
    .toSorted((a, b) => Number(b.topic === work.topic) - Number(a.topic === work.topic))
    .slice(0, 5);
  const text = texted(work, { site: all, ads: settings.ads, place: 'answer-text' });
  const plain = [work.brief, work.blocks?.length ? '' : work.words].filter(Boolean).join(' ').replace(/[#*_`>[\]]/g, ''); // prettier-ignore
  return {
    title: `${work.title} ${site.author.name}`,
    description: short(work.brief || plain || work.title),
    path,
    trail,
    image: work.image,
    index: !draft && !work.sample,
    main: `<main id="main" class="sw-split sw-section"><article class="sw-qa site-qa-page"><header class="sw-qa-head">${crumbs(trail)}<span class="sw-qa-mark sw-qa-mark-lg" aria-hidden="true">Q</span><h1 class="sw-qa-title">${esc(work.title)}</h1><p class="sw-byline"><span>${day(work.at ?? work.updatedAt)}</span>${work.topic && `<span>${esc(work.topic)}</span>`}${marks(work, draft)}</p></header>${work.brief && `<div class="sw-qa-answer"><span class="sw-qa-mark sw-qa-mark-a" aria-hidden="true">A</span><div><p>${esc(work.brief)}</p></div></div>`}${video}${text && `<div class="sw-prose">${text}</div>`}${
      work.links?.length
        ? `<ul class="sw-rows">${work.links
            .filter(({ address }) => /^https?:\/\//.test(address))
            .map(
              ({ name, address }) =>
                `<li><a class="sw-row" href="${esc(address)}"><span class="sw-tile sw-tile-sm">${icon('external')}</span><span class="sw-row-text"><span class="sw-row-name">${esc(name)}</span></span></a></li>`,
            )
            .join('')}</ul>`
        : ''
    }${text.includes(' data-sw-ad="') ? '' : advert('article', all, settings.ads, 'answer-text')}<div data-useful></div>${settings.share ? share(work.title, path) : ''}${askBox(settings)}</article><aside class="sw-rail" aria-label="Other questions"><div class="sw-rail sw-rail-stick">${
      rest.length
        ? `<section class="sw-widget"><h2 class="sw-widget-title">${icon('ask')}Also asked</h2><ul class="sw-widget-links">${rest.map(({ title, slug }) => `<li><a href="/answers/${slug}/">${esc(title)}</a></li>`).join('')}</ul></section>`
        : ''
    }${advert('rectangle', all, settings.ads, 'answer-side')}</div></aside></main>`,
    data: [
      {
        '@type': 'FAQPage',
        url: `${site.origin}${path}`,
        dateModified: work.updatedAt,
        author: { '@type': 'Person', name: site.author.name, url: `${site.origin}/` },
        mainEntity: [
          {
            '@type': 'Question',
            name: work.title,
            acceptedAnswer: { '@type': 'Answer', text: plain.slice(0, 1500) || work.title },
          },
        ],
      },
    ],
  };
}
