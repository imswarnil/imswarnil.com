/**
 * The first page. It is built with the site, and what changes without a build is written into it
 * here: the courses and projects of the console (works.js) and what is new on the blog, read from
 * its feed. In the built page each part stands between two comments, <!--live:courses--> and
 * <!--/live-->, with what is shown when nothing is known: a place that does not answer never keeps
 * the page waiting for longer than PATIENCE, and never breaks it.
 */
import site from '../apps/web/site.json' with { type: 'json' };
import { day, esc, icon, workCard } from './works.js';

/** @typedef {{ title: string, line: string, link: string, at: string, image: string, topic: string, kind: string }} Post */
/** @typedef {import('./works.js').Work} Work */
/** @typedef {{ waitUntil: (promise: Promise<unknown>) => void }} Context */

const PATIENCE = 1500;
/** How old the list of posts may be before it is asked for again, in milliseconds. */
const FRESH = 5 * 60_000;
const FEED = `${site.blog}rss/`;
/** Where pictures may come from: the page's own policy (pages/index.astro) says the same. */
const PICTURE = /^https:\/\/(media|blog|design)\.imswarnil\.com\/[^\s"'<>]+$/;

/** @param {string} text */
const plain = (text) =>
  text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

/** The posts in the blog's feed. Its collections are the first part of an address. @param {string} xml @returns {Post[]} */
export function posts(xml) {
  return xml
    .replace(/<content:encoded>[\s\S]*?<\/content:encoded>/g, '')
    .split('<item>')
    .slice(1)
    .flatMap((item) => {
      /** @param {string} name */
      const read = (name) =>
        plain(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(item)?.[1] ?? '');
      const link = read('link');
      const at = new Date(read('pubDate'));
      const image = plain(/<media:content url="([^"]*)"/.exec(item)?.[1] ?? '');
      if (!link.startsWith(site.blog) || !read('title') || Number.isNaN(at.getTime())) return [];
      return {
        title: read('title'),
        line: read('description'),
        link,
        at: at.toISOString(),
        image: PICTURE.test(image) ? image : '',
        topic: read('category'),
        kind: link.slice(site.blog.length).split('/')[0],
      };
    });
}

/** The feed, from this place's own store: a visitor waits for it only when nothing is kept. @param {Context | undefined} context */
async function feed(context) {
  const store = /** @type {any} */ (globalThis).caches?.default;
  const key = new Request(`${site.origin}/kept/blog-feed`);
  const ask = async () => {
    const found = await fetch(FEED, { signal: AbortSignal.timeout(10_000) });
    if (!found.ok) throw new Error(`the feed answered ${found.status}`);
    const xml = await found.text();
    await store?.put(
      key,
      new Response(xml, {
        headers: { 'cache-control': 'max-age=604800', 'x-at': String(Date.now()) },
      }),
    );
    return xml;
  };
  const kept = await store?.match(key);
  if (!kept) return posts(await ask());
  if (Date.now() - Number(kept.headers.get('x-at')) > FRESH)
    context?.waitUntil(ask().catch(() => null));
  return posts(await kept.text());
}

/** @param {string} drawing @param {string} name @param {string} id @param {string} says @param {[string, string]} [more] */
const head = (drawing, name, id, says, more) =>
  `<div class="sw-head">${icon(/** @type {any} */ (drawing))}<h2 class="sw-head-title" id="${id}">${name}</h2><span class="sw-head-says">${says}</span>${more ? `<a class="sw-more" href="${more[0]}">${more[1]}${icon('right', 'sm')}</a>` : ''}</div>`;
/** @param {string} id @param {string} inside */
const section = (id, inside) =>
  `<section class="sw-section" aria-labelledby="${id}">${inside}</section>`;
/** @param {Post} post @param {string} shape */
const card = (post, shape = '') =>
  `<a class="sw-card${shape}" href="${esc(post.link)}"><span class="sw-card-pic${post.image ? '' : ' sw-card-draw'}">${
    post.image
      ? `<img src="${esc(post.image)}" alt="" loading="lazy" decoding="async">`
      : icon('pen', 'lg')
  }</span><span><span class="sw-card-name">${esc(post.title)}</span>${post.line && `<span class="sw-card-line">${esc(post.line)}</span>`}<span class="sw-card-notes">${post.topic && `<span>${esc(post.topic)}</span>`}<span>${day(post.at)}</span></span></span></a>`;

/** @param {Post[]} all */
function writing(all) {
  const text = all.filter(({ kind }) => ['blog', 'newsletters'].includes(kind));
  if (text.length < 2) return '';
  // The large one is the newest that has a picture.
  const lead = text.find(({ image }) => image);
  const rest = text.filter((post) => post !== lead).slice(0, 4);
  const rows = `<ul class="sw-rows">${rest
    .map(
      (post) =>
        `<li><a class="sw-row" href="${esc(post.link)}"><span class="sw-tile">${icon(post.kind === 'newsletters' ? 'mail' : 'pen')}</span><span class="sw-row-text"><span class="sw-row-name">${esc(post.title)}</span>${post.line && `<span class="sw-row-line">${esc(post.line)}</span>`}</span><span class="sw-row-end">${day(post.at)}</span></a></li>`,
    )
    .join('')}</ul>`;
  return section(
    'h-blog',
    head('pen', 'Writing', 'h-blog', 'Posts and letters, on the blog', [site.blog, 'All writing']) +
      (lead
        ? `<div class="sw-grid-2">${card(lead, ' sw-card-lead')}<div>${rows}</div></div>`
        : rows),
  );
}

/** @param {Post[]} all */
function answers(all) {
  const some = all.filter(({ kind }) => kind === 'answers').slice(0, 4);
  if (!some.length) return '';
  return section(
    'h-answers',
    `${head('ask', 'Answers', 'h-answers', 'One question, one straight answer')}<ul class="sw-qa-cols">${some
      .map(
        (post) =>
          `<li><a class="sw-qa-item" href="${esc(post.link)}"><span class="sw-qa-mark" aria-hidden="true">Q</span><span class="sw-qa-q">${esc(post.title)}</span><span class="sw-qa-short">${esc(post.line)}</span><span class="sw-qa-notes">${post.topic && `<span>${esc(post.topic)}</span>`}<time datetime="${post.at.slice(0, 10)}">${day(post.at)}</time></span></a></li>`,
      )
      .join('')}</ul>`,
  );
}

/** @param {Post[]} all */
function travel(all) {
  const trips = all.filter(({ kind, image }) => kind === 'travel' && image).slice(0, 3);
  if (!trips.length) return '';
  return section(
    'h-travel',
    head('plane', 'Travel', 'h-travel', 'Where I went, and what it was like') +
      (trips.length === 1
        ? card(trips[0], ' sw-card-side')
        : `<ul class="${trips.length === 2 ? 'sw-grid-2' : 'sw-grid-3'}">${trips.map((trip) => `<li>${card(trip)}</li>`).join('')}</ul>`),
  );
}

/** @param {Work[]} works */
function courses(works) {
  if (!works.length) return '';
  // Real ones first.
  const some = [...works].sort((a, b) => Number(a.sample) - Number(b.sample)).slice(0, 3);
  return section(
    'h-courses',
    `${head('cap', 'Courses', 'h-courses', 'Lessons in order, at your own speed', ['/courses/', 'All courses'])}<ul class="${some.length === 2 ? 'sw-grid-2' : 'sw-grid-3'}">${some.map((work) => workCard('course', work)).join('')}</ul>`,
  );
}

/** @param {Work[]} works */
function projects(works) {
  const real = works.filter(({ sample }) => !sample);
  if (!real.length) return '';
  return `<ul class="sw-rows">${real
    .slice(0, 6)
    .map((work) => {
      const drawing = site.projects.find(({ slug }) => slug === work.slug)?.icon ?? 'box';
      return `<li><a class="sw-row" href="/projects/${esc(work.slug)}/"><span class="sw-tile">${icon(/** @type {any} */ (drawing))}</span><span class="sw-row-text"><span class="sw-row-name">${esc(work.title)}</span><span class="sw-row-line">${esc(work.line)}</span></span><span class="sw-row-end">${esc(work.tags[0] ?? '')}${icon('right', 'sm')}</span></a></li>`;
    })
    .join('')}</ul>`;
}

/**
 * @param {{ HOME: string, WORKS?: { fetch: (address: string) => Promise<Response> },
 *   ASSETS: { fetch: (request: Request) => Promise<Response> } }} env
 * @param {Context} [context]
 */
export async function home(env, context) {
  /** @template T @param {Promise<T>} what @returns {Promise<T | null>} */
  const patient = (what) => {
    const answer = what.catch(() => null);
    // One that is too late for this visitor is still kept for the next.
    context?.waitUntil(answer);
    return Promise.race([answer, new Promise((done) => setTimeout(() => done(null), PATIENCE))]);
  };
  /** @param {string} kind @returns {Promise<Work[]>} */
  const works = async (kind) => {
    const found = await env.WORKS?.fetch(`https://media.imswarnil.com/works/${kind}`);
    return found?.status === 200 ? (await found.json()).works : [];
  };
  const [built, news, taught, made] = await Promise.all([
    env.ASSETS.fetch(new Request(new URL('/', env.HOME))),
    patient(feed(context)),
    patient(works('course')),
    patient(works('project')),
  ]);
  if (!built.ok) return built;
  /** @type {Record<string, string>} */
  const parts = {
    writing: writing(news ?? []),
    answers: answers(news ?? []),
    travel: travel(news ?? []),
    courses: courses(taught ?? []),
    projects: projects(made ?? []),
  };
  const headers = new Headers(built.headers);
  for (const name of ['etag', 'last-modified', 'content-length']) headers.delete(name);
  const html = (await built.text()).replace(
    /<!--live:([a-z]+)-->([\s\S]*?)<!--\/live-->/g,
    (_, name, before) => parts[name] || before,
  );
  return new Response(html, { headers });
}
