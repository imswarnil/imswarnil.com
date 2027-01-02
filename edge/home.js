/**
 * The first page. It is built with the site, and what changes without a build is written into it
 * here: the courses and projects of the console (works.js) and what is new on the blog, read from
 * its feed. In the built page each part stands between two comments, <!--live:courses--> and
 * <!--/live-->, with what is shown when nothing is known: a place that does not answer never keeps
 * the page waiting for longer than PATIENCE, and never breaks it.
 */
import site from '../apps/web/site.json' with { type: 'json' };
import { advert, letIn } from './adverts.js';
import { ordered, places, searchWords, settled } from './settings.js';
import { videoCard, withFirst } from './videos.js';
import { count, day, esc, icon, workCard } from './works.js';

/** @typedef {{ title: string, line: string, link: string, at: string, image: string, topic: string, kind: string }} Post */
/** @typedef {import('./works.js').Work} Work */
/** @typedef {{ waitUntil: (promise: Promise<unknown>) => void }} Context */

const PATIENCE = 1500;
export const FEED = `${site.blog}rss/`;
/**
 * Where pictures may come from: the page's own policy (pages/index.astro) says the same. `media` is
 * the library's old name, which stays in old posts.
 */
const PICTURE = /^https:\/\/(library|media|blog|design)\.imswarnil\.com\/[^\s"'<>]+$/;

/** @param {string} text */
export const plain = (text) =>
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

/**
 * An answer from this place's own store: a visitor waits for it only when nothing is kept. An old
 * one is shown, and asked for again behind it.
 * @param {string} name @param {number} fresh  how old it may be, in milliseconds
 * @param {() => Promise<Response> | undefined} ask @param {Context | undefined} context
 */
export async function kept(name, fresh, ask, context) {
  const store = /** @type {any} */ (globalThis).caches?.default;
  const key = new Request(`${site.origin}/kept/${name}`);
  const renew = async () => {
    const found = await ask();
    if (found?.status !== 200) throw new Error(`${name} answered ${found?.status}`);
    const text = await found.text();
    await store?.put(
      key,
      new Response(text, {
        headers: { 'cache-control': 'max-age=604800', 'x-at': String(Date.now()) },
      }),
    );
    return text;
  };
  const last = await store?.match(key);
  if (!last) return renew();
  if (Date.now() - Number(last.headers.get('x-at')) > fresh)
    context?.waitUntil(renew().catch(() => null));
  return last.text();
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
  const top = head('pen', 'Writing', 'h-blog', 'Posts, on the blog', [site.blog, 'All writing']);
  // Two stand side by side: one of them large would leave the other alone beside it.
  if (text.length === 2 && text.every(({ image }) => image))
    return section(
      'h-blog',
      `${top}<div class="sw-grid-2">${text.map((post) => card(post, ' sw-card-lead')).join('')}</div>`,
    );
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
    top +
      (lead
        ? `<div class="sw-grid-2">${card(lead, ' sw-card-lead')}<div>${rows}</div></div>`
        : rows),
  );
}

/**
 * The console's own answers and trips come first, then the older ones of the blog. A sample is no news.
 * @param {any[] | null} works @param {'answers' | 'travel'} kind @returns {Post[]}
 */
const own = (works, kind) =>
  (works ?? [])
    .filter(({ sample }) => !sample)
    .map((one) => ({
      title: one.title,
      line: kind === 'answers' ? one.brief : one.line,
      link: `/${kind}/${one.slug}/`,
      at: one.at ?? one.updatedAt,
      topic: one.topic ?? '',
      image: one.image,
      kind,
    }));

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

/** The newest one large, and the ones before it. @param {import('./videos.js').InList[]} all @param {boolean} counts */
function videos(all, counts) {
  const [first, ...rest] = ordered(
    all.filter((video) => !video.short),
    'newest',
  );
  if (!first) return '';
  return section(
    'h-videos',
    `${head('play', 'Videos', 'h-videos', 'Where it started, and what came after', ['/videos/', 'All videos'])}<div class="site-tv-first">${videoCard(first, { counts, wide: true })}</div>${
      rest.length
        ? `<ul class="${rest.length === 1 ? 'site-tv-one' : rest.length === 2 ? 'sw-grid-2' : 'sw-grid-3'}">${rest
            .slice(0, 3)
            .map((video) => `<li>${videoCard(video, { counts, wide: rest.length === 1 })}</li>`)
            .join('')}</ul>`
        : ''
    }`,
  );
}

/** Where to begin: four blocks, each with how much is behind it. @param {{ seen: number, read: number, taught: Work[], made: Work[] }} what */
function start({ seen, read, taught, made }) {
  const lessons = taught.reduce((sum, { lessons: n = 0 }) => sum + n, 0);
  const real = made.filter(({ sample }) => !sample).length;
  // The ground and the pattern of each, its address, its drawing, its name, a line and how much there is.
  const doors = [
    ['ink', 'rows', '/videos/', 'play', 'Watch', 'Moving, working, starting again', count(seen, 'video')],
    ['grey', 'grid', '/courses/', 'cap', 'Learn', 'Java, SQL and what is next', lessons ? count(lessons, 'lesson') : 'Free'],
    ['soft', 'slant', site.blog, 'pen', 'Read', 'Posts on work, moving and travel', read > 1 ? count(read, 'post') : 'The blog'],
    ['soft', 'dots', '/projects/', 'box', 'Build', 'Things that are still running', real ? count(real, 'project') : 'Projects'],
  ]; // prettier-ignore
  return `<nav class="sw-blocks sw-blocks-even site-doors" aria-label="Where to begin">${doors
    .map(
      ([ground, pattern, href, drawing, name, line, much]) =>
        `<a class="sw-block sw-block-${ground}" href="${href}"><i class="sw-pattern sw-pattern-fill sw-pattern-${pattern} sw-pattern-fade" aria-hidden="true"></i><span class="sw-block-words">${icon(/** @type {any} */ (drawing))}<span class="sw-block-title">${name}</span><span class="sw-block-line"><b>${much}</b>${line}</span></span></a>`,
    )
    .join('')}</nav>`;
}

/** The parts in the owner's order, without the ones that are off, and an advert after some of them. @param {string} html @param {import('./settings.js').All['site']} all */
export function arranged(html, all) {
  return html.replace(/<!--parts-->([\s\S]*?)<!--\/parts-->/, (_, inside) => {
    const parts = new Map(
      [...inside.matchAll(/<!--part:([a-z]+)-->([\s\S]*?)<!--\/part-->/g)].map(([, id, part]) => [
        id,
        part.trim(),
      ]),
    );
    const shown = all.home.flatMap(({ id, on }) => (on && parts.get(id) ? [parts.get(id)] : []));
    const ads = [
      advert('feed', all, true, 'home-1'),
      advert('leaderboard', all, true, 'home-2'),
      advert('article', all, true, 'home-3'),
    ];
    return shown
      .map((part, i) => {
        const ad = i % 2 === 1 && i < shown.length - 1 ? ads[(i - 1) / 2] : '';
        return part + (ad && `<div class="site-ad">${ad}</div>`);
      })
      .join('');
  });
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

const DRAWN = ['youtube', 'instagram', 'x', 'github'];
/**
 * Where to follow: one bar with one button, and the other places as small ones under it. YouTube has its
 * own part on this page, so it only gets the bar when nothing else is there.
 * @param {import('./settings.js').Place[]} all
 */
export function follow(all) {
  const [first, ...rest] = [
    ...all.filter(({ id }) => id === 'instagram'),
    ...all.filter(({ id }) => id !== 'instagram' && id !== 'youtube'),
    ...all.filter(({ id }) => id === 'youtube'),
  ];
  if (!first) return '';
  /** @param {string} id @param {'sm' | 'lg'} size */
  const mark = (id, size) =>
    icon(/** @type {any} */ (DRAWN.includes(id) ? `brand-${id}` : 'share'), size);
  const name = esc(first.name);
  const line =
    first.id === 'instagram'
      ? 'A video takes weeks. Instagram is for the days in between, so follow along there.'
      : `A video takes weeks. ${name} is for the days in between.`;
  const more = rest.length
    ? `<p class="sw-btns site-follow">${rest
        .map(
          (one) =>
            `<a class="sw-btn sw-btn-sm" href="${esc(one.address)}" rel="me">${mark(one.id, 'sm')}${esc(one.name)}</a>`,
        )
        .join('')}</p>`
    : '';
  return `<aside class="sw-follow sw-follow-lg" aria-label="${name}"><span class="sw-tile sw-tile-lg">${mark(first.id, 'lg')}</span><div class="sw-follow-text"><p class="sw-follow-name">${name}</p><p class="sw-follow-line">${line}</p></div><a class="sw-btn" href="${esc(first.address)}" rel="me">${mark(first.id, 'sm')}Follow on ${name}</a></aside>${more}`;
}
/** The same places for Google and other readers: "sameAs" in the page's data. @param {string} html @param {import('./settings.js').Place[]} all */
export const sameAs = (html, all) =>
  html.replace(
    /"sameAs":\[[^\]]*\]/,
    () =>
      `"sameAs":${JSON.stringify(all.map(({ address }) => address)).replaceAll('<', '\\u003c')}`,
  );
/** The head of the page with the owner's words. @param {string} html @param {ReturnType<typeof searchWords>} words */
export function headed(html, { title, line, picture }) {
  /** @type {[RegExp, string][]} */
  const changes = [];
  /** @param {string} which @param {string} value */
  const meta = (which, value) =>
    changes.push([new RegExp(`<meta ${which} content="[^"]*">`), `<meta ${which} content="${esc(value)}">`]); // prettier-ignore
  if (title) {
    changes.push([/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`]);
    meta('property="og:title"', title);
  }
  if (line) {
    meta('name="description"', line);
    meta('property="og:description"', line);
  }
  if (picture) {
    meta('property="og:image"', picture);
    // The size and the words are those of the site's own picture.
    for (const name of ['width', 'height', 'alt'])
      changes.push([new RegExp(`<meta property="og:image:${name}"[^>]*>`), '']);
  }
  // A function, so that a "$" in the text is only a "$".
  return changes.reduce((all, [what, by]) => all.replace(what, () => by), html);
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
  const works = async (kind) => (await told(kind, `${kind}s`)).works;
  /** @param {string} path @param {string} name @returns {Promise<any>} */
  const told = async (path, name) =>
    JSON.parse(
      await kept(
        name,
        60_000,
        () => env.WORKS?.fetch(`https://library.imswarnil.com/works/${path}`),
        context,
      ),
    );
  const feed = () => fetch(FEED, { signal: AbortSignal.timeout(10_000) });
  const [built, news, taught, made, seen, set, been, asked] = await Promise.all([
    env.ASSETS.fetch(new Request(new URL('/', env.HOME))),
    patient(kept('blog-feed', 5 * 60_000, feed, context).then(posts)),
    patient(works('course')),
    patient(works('project')),
    patient(told('video', 'videos')),
    patient(told('settings', 'settings')),
    patient(works('trip')),
    patient(works('answer')),
  ]);
  if (!built.ok) return built;
  const mine = withFirst(seen?.works);
  const all = settled('site', set?.settings?.site);
  const there = places(set?.settings?.social);
  if (there && !there.length) all.home = all.home.filter(({ id }) => id !== 'follow');
  /** @type {Record<string, string>} */
  const parts = {
    start: start({
      seen: mine.length,
      read: (news ?? []).filter(({ kind }) => kind === 'blog').length,
      taught: taught ?? [],
      made: made ?? [],
    }),
    videos: videos(mine, settled('video', seen?.settings).counts),
    writing: writing(news ?? []),
    answers: answers([...own(asked, 'answers'), ...(news ?? [])]),
    travel: travel([...own(been, 'travel'), ...(news ?? [])]),
    courses: courses(taught ?? []),
    projects: projects(made ?? []),
    follow: follow(there ?? []),
  };
  const headers = new Headers(built.headers);
  for (const name of ['etag', 'last-modified', 'content-length']) headers.delete(name);
  const html = (await built.text()).replace(
    /<!--live:([a-z]+)-->([\s\S]*?)<!--\/live-->/g,
    (_, name, before) => parts[name] || before,
  );
  const page = headed(arranged(html, all), searchWords(set?.settings?.search));
  return new Response(letIn(there?.length ? sameAs(page, there) : page), { headers });
}
