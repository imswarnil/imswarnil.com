/**
 * /search.json: everything on the site and the blog that can be found, in one small list that the
 * search window reads once (apps/web/src/scripts/search.ts). Pages and videos come from site.json,
 * courses, lessons and projects from the console, posts from the blog's feed. A part that does not
 * answer is left out, and the list is then not kept for long.
 */
import site from '../apps/web/site.json' with { type: 'json' };
import { FEED, kept, plain, posts } from './home.js';
import { withFirst } from './videos.js';

/** Title, line, address, kind, and more words to look in. @typedef {{ t: string, l: string, u: string, k: string, w?: string }} Found */
/** @typedef {import('./works.js').Work} Work */

const FRESH = 5 * 60_000;
/** @type {Record<string, string>} */
const KINDS = { answers: 'Answer', travel: 'Travel', newsletters: 'Letter', courses: 'Lesson' };

/** The text of each post in the feed, by its address. @param {string} xml */
const texts = (xml) =>
  new Map(
    xml
      .split('<item>')
      .slice(1)
      .map((item) => [
        plain(/<link>([\s\S]*?)<\/link>/.exec(item)?.[1] ?? ''),
        plain(/<content:encoded>([\s\S]*?)<\/content:encoded>/.exec(item)?.[1] ?? '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .slice(0, 1200),
      ]),
  );

/**
 * @param {Parameters<typeof import('./works.js').works>[1]} env
 * @param {{ waitUntil: (promise: Promise<unknown>) => void }} [context]
 */
export async function searchable(env, context) {
  let whole = true;
  /** @template T @param {Promise<T>} what @param {T} other */
  const or = (what, other) =>
    what.catch(() => {
      whole = false;
      return other;
    });
  /** @param {string} path @returns {Promise<any>} */
  const ask = async (path) =>
    JSON.parse(
      await kept(
        path.replace('/', '-'),
        FRESH,
        () => env.WORKS?.fetch(`https://library.imswarnil.com/works/${path}`),
        context,
      ),
    );
  const feed = () => fetch(FEED, { signal: AbortSignal.timeout(10_000) });
  const [taught, made, seen, been, asked, xml] = await Promise.all([
    or(ask('course'), { works: [] }),
    or(ask('project'), { works: [] }),
    // Until the console has videos it answers nothing here, which is not a fault.
    ask('video').catch(() => ({ works: [] })),
    ask('trip').catch(() => ({ works: [] })),
    ask('answer').catch(() => ({ works: [] })),
    or(kept('blog-feed', FRESH, feed, context), ''),
  ]);
  const lessons = await Promise.all(
    taught.works.map(async (/** @type {Work} */ { slug, title }) =>
      (await or(ask(`course/${slug}`), { sections: [] })).sections.flatMap(
        (/** @type {{ lessons: { slug: string, title: string }[] }} */ unit) =>
          unit.lessons.map((one) => ({
            t: one.title,
            l: title,
            u: `/courses/${slug}/${one.slug}/`,
            k: 'Lesson',
          })),
      ),
    ),
  );
  /** @param {string} base @param {string} k @returns {(work: Work) => Found} */
  const work = (base, k) => (one) => ({
    t: one.title,
    l: one.line,
    u: `${base}${one.slug}/`,
    k,
    w: [...one.tags, ...(one.learn ?? [])].join(' '),
  });
  const said = texts(xml);
  /** @type {Found[]} */
  const all = [
    ...site.pages.map(({ name, description, path }) => ({
      t: name,
      l: description,
      u: path,
      k: 'Page',
    })),
    .../** @type {import('./videos.js').Video[]} */ (withFirst(seen.works)).map(
      ({ title, line, slug, tags, series, chapters = [] }) => ({
        t: title,
        l: line,
        u: `/videos/${slug}/`,
        k: 'Video',
        w: [...tags, series, ...chapters.map(({ name }) => name)].join(' '),
      }),
    ),
    ...taught.works.map(work('/courses/', 'Course')),
    ...made.works.map(work('/projects/', 'Project')),
    ...been.works.map((/** @type {any} */ one) => ({
      ...work('/travel/', 'Travel')(one),
      w: [...one.tags, ...one.stops.map((/** @type {any} */ { name }) => name)].join(' '),
    })),
    ...asked.works.map((/** @type {any} */ one) => ({
      ...work('/answers/', 'Answer')(one),
      l: one.brief,
      w: [...one.tags, one.topic].join(' '),
    })),
    ...posts(xml).map((post) => ({
      t: post.title,
      l: post.line,
      u: post.link,
      k: KINDS[post.kind ?? ''] ?? 'Post',
      w: `${post.topic} ${said.get(post.link) ?? ''}`,
    })),
    ...lessons.flat(),
  ];
  return Response.json(all, {
    headers: { 'cache-control': `public, max-age=${whole ? 300 : 10}` },
  });
}
