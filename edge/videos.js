/**
 * The videos: the page with all of them, and a page for each. Like courses they are written in the
 * console (works.js asks for them). Until the first one is published there, the two of site.json
 * stand here. Nothing plays on the page with all of them: a picture leads to the video's own page,
 * where the chapters are. Nothing is asked of YouTube's player before play is pressed, and the
 * pictures come through this site (thumb.js).
 */
import site from '../apps/web/site.json' with { type: 'json' };
import { advert } from './adverts.js';
import { ordered } from './settings.js';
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
} from './works.js';

/** @typedef {import('./settings.js').All} All */
/**
 * @typedef {{ title: string, slug: string, line: string, image: string, alt: string, tags: string[],
 *   sample: boolean, at: string, updatedAt: string, video: string, youtube: string, seconds: number,
 *   quality: string, captions: boolean, short: boolean, series: string, part: number,
 *   counts: null | { views: number, likes: number, comments: number, at: string } }} InList
 * @typedef {InList & { words: string, blocks?: unknown[],
 *   questions?: { question: string, answer: string, at: string }[], chapters: { at: number, name: string }[],
 *   channel: { name: string, address: string } | null, links: { name: string, address: string }[],
 *   comments: { name: string, words: string, likes: number, at: string, answer: string }[] }} Video
 */

/** The first ones, from before the console knew videos. They stay, each until the console has it too. @type {Video[]} */
export const FIRST = site.videos.map(
  ({ id, slug, title, line, at, seconds, quality, chapters }) => ({
    title,
    slug,
    line,
    image: '',
    alt: '',
    tags: ['Bangalore', 'Jobs'],
    sample: false,
    at: `${at}T00:00:00.000Z`,
    updatedAt: `${at}T00:00:00.000Z`,
    video: `https://www.youtube.com/watch?v=${id}`,
    youtube: id,
    seconds,
    quality,
    captions: false,
    short: false,
    series: '',
    part: 0,
    counts: null,
    words: '',
    chapters: chapters.map(([second, name]) => ({ at: Number(second), name: String(name) })),
    channel: null,
    links: [],
    comments: [],
  }),
);

/** The console's, and those of the first that it does not have. @template {{ youtube: string }} T @param {T[] | null | undefined} works */
export const withFirst = (works) => {
  const known = new Set(works?.map(({ youtube }) => youtube));
  return [...(works ?? []), ...FIRST.filter(({ youtube }) => !known.has(youtube))];
};

/** 3:56, or 1:02:03. @param {number} seconds */
export const clock = (seconds) => {
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
};
/** For a machine and for a screen reader. @param {number} s */
const iso = (s) => `PT${Math.floor(s / 60)}M${s % 60}S`;
/** 12,400 or 1.2M. @param {number} n */
const many = (n) =>
  new Intl.NumberFormat('en-GB', { notation: n < 100_000 ? 'standard' : 'compact' }).format(n);
const YOUTUBE_ID = /^[\w-]{11}$/;

/** The owner's own picture, or YouTube's by way of this site. @param {{ image: string, youtube?: string }} video */
export const pictureOf = ({ image, youtube }) =>
  image || (youtube && YOUTUBE_ID.test(youtube) ? `/thumb/${youtube}.jpg` : '');
/** @param {InList} video @param {string} [more] */
const still = (video, more = ' loading="lazy"') => {
  const from = pictureOf(video);
  return from
    ? `<img src="${esc(from)}" alt="${esc(video.alt)}" width="1280" height="720" decoding="async"${more}>`
    : icon('play', 'lg');
};

/** What stands on a picture: a small play mark, how sharp it is and how long it runs. @param {InList} video */
const on = ({ seconds, quality, captions }) =>
  `<span class="site-tv-play" aria-hidden="true">${icon('start')}</span><span class="site-tv-marks">${quality && `<span>${esc(quality)}</span>`}${captions ? '<span>CC</span>' : ''}${seconds ? `<time datetime="${iso(seconds)}">${clock(seconds)}</time>` : ''}</span>`;
/** @param {InList} video @param {boolean} counts */
const notes = (video, counts) =>
  [
    day(video.at),
    video.series && (video.part ? `${video.series}, part ${video.part}` : video.series),
    counts && video.counts?.views && `${many(video.counts.views)} views`,
  ]
    .filter(Boolean)
    .map((one) => `<span>${esc(one)}</span>`)
    .join('') + marks(video, false);

/** @param {InList} video @param {{ counts?: boolean, wide?: boolean, soon?: boolean }} [how] */
export const videoCard = (video, { counts = true, wide = false, soon = false } = {}) =>
  `<a class="sw-card site-tv${wide ? ' sw-card-side' : ''}" href="/videos/${esc(video.slug)}/"><span class="sw-card-pic${pictureOf(video) ? '' : ' sw-card-draw'}">${still(video, soon ? ' fetchpriority="high"' : undefined)}${on(video)}</span><span><span class="sw-card-name">${esc(video.title)}</span>${video.line && `<span class="sw-card-line">${esc(video.line)}</span>`}<span class="sw-card-notes">${notes(video, counts)}</span></span></a>`;
/** @param {InList} video */
const upright = (video) =>
  `<li><a class="site-tv" href="/videos/${esc(video.slug)}/"><span class="site-tv-short">${still(video)}${on(video)}</span><b>${esc(video.title)}</b></a></li>`;

/** The channel's button: a new window of YouTube asks whether to subscribe. */
export const SUBSCRIBE = `${site.youtube.url}?sub_confirmation=1`;
/** @param {All['video']} settings */
const ask = (settings) =>
  settings.subscribe
    ? `<section class="sw-cta sw-cta-ruled sw-watch-after" aria-labelledby="h-channel"><span class="sw-tile sw-tile-lg">${icon('brand-youtube', 'lg')}</span><h2 class="sw-cta-title" id="h-channel">${esc(settings.askTitle || 'Every video is on YouTube first')}</h2><p class="sw-cta-line">${esc(settings.askLine || 'Subscribe there, and the next one finds you.')}</p><p class="sw-btns"><a class="sw-btn sw-btn-main" href="${SUBSCRIBE}">${icon('bell', 'sm')}Subscribe to ${site.youtube.handle}</a></p></section>`
    : '';

/** @param {InList[]} given @param {All['video']} settings @param {All['site']} all @returns {import('./works.js').Page} */
export function videosPage(given, settings, all) {
  const videos = ordered(given, settings.order === 'own' ? 'newest' : settings.order);
  const wide = videos.filter((video) => !video.short);
  const small = videos.filter((video) => video.short);
  const [first, ...rest] = settings.shape === 'grid' && wide.length > 2 ? wide : [null, ...wide];
  const name = settings.title || 'Videos';
  const line = settings.line || 'Where it started, what I am building, and how it actually went.';
  /** @type {[string, string][]} */
  const trail = [
    ['Home', '/'],
    [name, '/videos/'],
  ];
  const topics = [...new Set(rest.flatMap((video) => [video?.series, ...(video?.tags ?? [])]))]
    .filter((one) => one)
    .slice(0, 10);
  const chips =
    rest.length > 3 && topics.length > 1
      ? `<p class="sw-tags site-chips" data-chips hidden>${['', ...topics].map((topic, i) => `<button class="sw-tag" type="button" aria-pressed="${!i}" data-topic="${esc(topic)}">${esc(topic || 'All')}</button>`).join('')}</p>`
      : '';
  const grid = `<ul class="${settings.shape === 'rows' ? 'sw-stack sw-stack-5' : settings.shape === 'large' || rest.length < 3 ? 'sw-grid-2' : 'sw-grid-3'}" data-topics>${rest
    .map((video, i) =>
      video
        ? `<li data-of="${esc([video.series, ...video.tags].filter(Boolean).join('|'))}">${videoCard(video, { counts: settings.counts, wide: settings.shape === 'rows', soon: !first && i < 2 })}</li>`
        : '',
    )
    .join('')}</ul>`;
  const real = videos.filter(({ sample }) => !sample);
  const time = videos.reduce((sum, { seconds }) => sum + seconds, 0);
  return {
    title: `${name} by ${site.author.name}`,
    description: short(
      `${count(real.length, 'video')} by ${site.author.name}, each with its chapters: ${real.map(({ title }) => title).join(', ')}.`,
    ),
    path: '/videos/',
    trail,
    index: real.length > 0,
    main: `<main class="sw-wrap" id="main"><header class="sw-hero"><div class="sw-hero-text">${crumbs(trail)}<h1 class="sw-hero-title">${esc(name)}</h1><p class="sw-hero-line">${esc(line)}</p><p class="sw-byline"><span>${icon('play')}${count(videos.length, 'video')}</span>${time ? `<span>${icon('clock')}${clock(time)} in all</span>` : ''}</p><p class="sw-btns"><a class="sw-btn sw-btn-main" href="${SUBSCRIBE}">${icon('brand-youtube', 'sm')}Subscribe</a><a class="sw-btn" href="${site.youtube.url}" rel="me">The channel</a></p></div></header>${first ? `<section class="site-newest" aria-label="The newest video">${videoCard(first, { counts: settings.counts, wide: true, soon: true })}</section>` : ''}<section class="sw-section sw-stack" aria-label="All videos">${chips}${grid}</section>${advert('feed', all, settings.ads, 'videos-list')}${
      small.length
        ? `<section class="sw-section" aria-labelledby="h-shorts">${head('phone', 'Shorts', 'h-shorts', 'Upright, and over in a minute or so')}<ul class="sw-strip sw-strip-tall" tabindex="0" aria-label="Shorts">${small.map(upright).join('')}</ul></section>`
        : ''
    }${ask(settings)}${advert('leaderboard', all, settings.ads, 'videos-foot')}</main>`,
    data: [
      {
        '@type': 'ItemList',
        itemListElement: real.map(({ slug, title }, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: title,
          url: `${site.origin}/videos/${slug}/`,
        })),
      },
    ],
  };
}

/** @param {{ at: number, name: string }[]} chapters @param {string} address  of the page @param {string} of  which player */
export const chapterList = (chapters, address, of) =>
  `<ol class="sw-chapters" aria-label="Chapters" data-chapters>${chapters
    .map(
      ({ at, name }) =>
        `<li><a href="${esc(address)}?t=${at}" data-start="${at}" data-of="${esc(of)}"><time datetime="${iso(at)}">${clock(at)}</time><span>${esc(name)}</span></a></li>`,
    )
    .join('')}</ol>`;

/** YouTube's player behind a press, or a file of the library. @param {{ title: string, video: string, image: string, alt?: string, youtube?: string, seconds?: number, short?: boolean }} video */
export function screen({ title, video, image, youtube = '', seconds = 0, short: small = false }) {
  const from = pictureOf({ image, youtube });
  const shape = `sw-player${small ? ' sw-player-short' : ''}`;
  if (!YOUTUBE_ID.test(youtube))
    return `<div class="${shape}"><video src="${esc(video)}"${from && ` poster="${esc(from)}"`} preload="metadata" playsinline controls data-video="file"></video></div>`;
  return `<div class="${shape}">${from && `<img src="${esc(from)}" alt="" width="1280" height="720" fetchpriority="high" decoding="async">`}<a class="sw-player-play" href="https://www.youtube.com/watch?v=${youtube}" data-youtube="${youtube}" data-title="${esc(title)}" aria-label="Play: ${esc(title)}">${icon('start')}</a>${seconds ? `<span class="sw-player-length">${clock(seconds)}</span>` : ''}</div>`;
}

/**
 * @param {{ work: Video, draft: boolean }} one @param {InList[]} others
 * @param {All['video']} settings @param {All['site']} all @returns {import('./works.js').Page}
 */
export function videoPage({ work: video, draft }, others, settings, all) {
  const path = `/videos/${video.slug}/`;
  /** @type {[string, string][]} */
  const trail = [
    ['Home', '/'],
    [settings.title || 'Videos', '/videos/'],
    [video.title, path],
  ];
  const { youtube, chapters, counts, comments } = video;
  const from = pictureOf(video);
  const file = youtube || 'file';
  const run = video.series
    ? others
        .filter(({ series }) => series === video.series)
        .toSorted((a, b) => a.part - b.part || a.at.localeCompare(b.at))
    : ordered(others, 'oldest');
  const here = run.findIndex(({ slug }) => slug === video.slug);
  const next = here < 0 ? undefined : run[here + 1];
  const alike = (/** @type {InList} */ one) =>
    (one.series && one.series === video.series ? 5 : 0) +
    one.tags.filter((tag) => video.tags.includes(tag)).length;
  const more = ordered(
    others.filter(({ slug, short: small }) => slug !== video.slug && !small),
    'newest',
  )
    .toSorted((a, b) => alike(b) - alike(a))
    .slice(0, 3);
  const watch = youtube ? `https://www.youtube.com/watch?v=${youtube}` : '';
  const links = video.links.filter(({ address }) => /^https:\/\//.test(address));
  const image = from && new URL(from, site.origin).href;
  const said =
    settings.youtubeComments && youtube && comments.length
      ? `<section aria-labelledby="h-said">${head('talk', 'What people said', 'h-said', 'On YouTube')}<ul class="sw-comments">${comments
          .map(
            (one) =>
              `<li class="sw-comment"><span class="sw-face" aria-hidden="true">${esc([...one.name.replace(/^@/, '')][0]?.toUpperCase() ?? '?')}</span><div><p class="sw-comment-who"><b>${esc(one.name)}</b><time datetime="${esc(one.at.slice(0, 10))}">${day(one.at)}</time>${one.likes ? `<span class="site-likes">${icon('thumb', 'sm')}${many(one.likes)}<span class="sw-sr"> likes</span></span>` : ''}</p><div class="sw-comment-says"><p>${esc(one.words)}</p></div>${one.answer && `<div class="site-answer"><p class="sw-comment-who"><b>Swarnil</b></p><p>${esc(one.answer)}</p></div>`}</div></li>`,
          )
          .join(
            '',
          )}</ul><p class="sw-btns"><a class="sw-btn" href="${watch}">${icon('talk', 'sm')}Write one on YouTube</a></p></section>`
      : '';
  // The ones the owner has answered. Who asked is not known here: the console does not say it.
  const questions = (video.questions ?? []).filter(({ question, answer }) => question && answer);
  const asked = questions.length
    ? `<section aria-labelledby="h-asked">${head('ask', 'Questions and answers', 'h-asked', 'Asked under the video')}<div class="site-asked">${questions
        .map(
          ({ question, answer }, i) =>
            `<details class="sw-fold"${i ? '' : ' open'}><summary>${esc(question)}${icon('down')}</summary><div>${answer
              .split(/\n{2,}/)
              .map((part) => `<p>${esc(part.trim()).replaceAll('\n', '<br>')}</p>`)
              .join('')}</div></details>`,
        )
        .join('')}</div></section>`
    : '';
  const about = facts([
    ['Length', video.seconds ? clock(video.seconds) : undefined],
    ['Came out', day(video.at)],
    ['Sharpness', video.quality],
    ['Subtitles', video.captions ? 'Yes' : undefined],
    ['Series', video.series],
    ['Views', settings.counts && counts?.views ? many(counts.views) : undefined],
    ['Likes', settings.counts && counts?.likes ? many(counts.likes) : undefined],
    ['Comments', settings.counts && counts?.comments ? many(counts.comments) : undefined],
  ]);
  const text = texted(video, { site: all, ads: settings.ads, place: 'video-text' });
  return {
    title: `${video.title}: a video by ${site.author.name}`,
    description: short(video.line || `${video.title}, a video by ${site.author.name}.`),
    path,
    trail,
    image,
    index: !draft && !video.sample,
    main: `<main id="main"><section class="site-cinema" data-sw-theme="dark">${from && `<img class="site-cinema-glow" src="${esc(from)}" alt="" width="1280" height="720" decoding="async">`}<div class="sw-wrap site-cinema-in">${crumbs(trail)}<div class="site-cinema-screen${chapters.length ? ' site-cinema-with' : ''}${video.short ? ' site-cinema-short' : ''}">${screen(video)}${
      chapters.length
        ? `<section class="site-cinema-side" aria-labelledby="h-chapters"><h2 class="sw-widget-title" id="h-chapters">${icon('list')}Chapters<small>${chapters.length}</small></h2>${chapterList(chapters, path, file)}</section>`
        : ''
    }</div><header class="site-cinema-says"><div class="sw-stack sw-stack-3"><p class="sw-tags"><span class="sw-tag">${icon(video.short ? 'phone' : 'play')}${video.short ? 'Short' : 'Video'}</span>${video.quality && `<span class="sw-tag">${esc(video.quality)}</span>`}${video.tags.map((tag) => `<span class="sw-tag">${esc(tag)}</span>`).join('')}${marks(video, draft)}</p><h1 class="sw-h1">${esc(video.title)}</h1>${video.line && `<p class="sw-lead">${esc(video.line)}</p>`}<p class="sw-byline"><span><time datetime="${esc(video.at.slice(0, 10))}">${day(video.at)}</time></span>${video.seconds ? `<span>${icon('clock')}${clock(video.seconds)}</span>` : ''}${settings.counts && counts?.views ? `<span>${icon('eye')}${many(counts.views)} views</span>` : ''}</p></div><p class="sw-btns">${watch && `<a class="sw-btn sw-btn-main" href="${watch}">${icon('brand-youtube', 'sm')}Watch on YouTube</a>`}${settings.subscribe ? `<a class="sw-btn" href="${SUBSCRIBE}">${icon('bell', 'sm')}Subscribe</a>` : ''}</p></header></div></section><div class="sw-split sw-section site-under-screen"><div class="sw-stack sw-stack-7">${text.includes(' data-sw-ad="') ? '' : advert('article', all, settings.ads, 'video-text')}${text && `<div class="sw-prose">${text}</div>`}${
      links.length
        ? `<section aria-labelledby="h-links">${head('link', 'From the video', 'h-links')}<ul class="sw-rows sw-rows-tight">${links.map(({ name, address }) => `<li><a class="sw-row" href="${esc(address)}"><span class="sw-row-text"><span class="sw-row-name">${esc(name)}</span></span><span class="sw-row-end">${icon('external', 'sm')}</span></a></li>`).join('')}</ul></section>`
        : ''
    }${asked}${said}<div data-useful></div>${settings.share ? share(video.title, path) : ''}</div><aside class="sw-rail" aria-label="About the video"><div class="sw-rail sw-rail-stick"><section class="sw-widget"><h2 class="sw-widget-title">${icon('play')}The video</h2>${about}</section>${next ? `<section class="sw-widget"><h2 class="sw-widget-title">${icon('right')}Watch next</h2>${videoCard(next, { counts: false })}</section>` : ''}${advert('rectangle', all, settings.ads, 'video-side')}</div></aside></div><div class="sw-wrap site-after">${advert('leaderboard', all, settings.ads, 'video-foot')}${
      more.length
        ? `<section aria-labelledby="h-more">${head('play', 'More to watch', 'h-more', '', ['/videos/', 'All videos'])}<ul class="sw-grid-3">${more.map((one) => `<li>${videoCard(one, { counts: settings.counts })}</li>`).join('')}</ul></section>`
        : ''
    }${ask(settings)}</div></main>`,
    data: [
      {
        '@type': 'VideoObject',
        '@id': `${site.origin}${path}#video`,
        name: video.title,
        description: video.line || video.title,
        uploadDate: video.at,
        ...(video.seconds && { duration: iso(video.seconds) }),
        ...(image && { thumbnailUrl: image }),
        ...(youtube
          ? { embedUrl: `https://www.youtube-nocookie.com/embed/${youtube}`, sameAs: watch }
          : { contentUrl: video.video }),
        url: `${site.origin}${path}`,
        inLanguage: site.language,
        author: { '@type': 'Person', name: site.author.name, url: `${site.origin}/` },
        ...(counts?.views && {
          interactionStatistic: {
            '@type': 'InteractionCounter',
            interactionType: { '@type': 'WatchAction' },
            userInteractionCount: counts.views,
          },
        }),
        ...(chapters.length && {
          hasPart: chapters.map(({ at, name }, i) => ({
            '@type': 'Clip',
            name,
            startOffset: at,
            endOffset: chapters[i + 1]?.at ?? video.seconds,
            url: `${site.origin}${path}?t=${at}`,
          })),
        }),
      },
      ...(questions.length
        ? [
            {
              '@type': 'FAQPage',
              '@id': `${site.origin}${path}#questions`,
              url: `${site.origin}${path}`,
              inLanguage: site.language,
              mainEntity: questions.map(({ question, answer }) => ({
                '@type': 'Question',
                name: question,
                acceptedAnswer: { '@type': 'Answer', text: answer },
              })),
            },
          ]
        : []),
    ],
  };
}

/**
 * YouTube's still of a video, through this site: nobody's address goes to Google for a picture, and
 * the page's policy stays closed. Only for pages of this site, and only pictures.
 * @param {Request} request @param {URL} url
 */
export async function thumb(request, url) {
  const id = /^\/thumb\/([\w-]{11})\.jpg$/.exec(url.pathname)?.[1];
  const from = request.headers.get('sec-fetch-site');
  if (!id || request.method !== 'GET' || from === 'cross-site')
    return new Response(null, { status: 404 });
  for (const size of ['maxresdefault', 'hq720', 'hqdefault']) {
    const found = await fetch(`https://i.ytimg.com/vi/${id}/${size}.jpg`, {
      // Kept at Cloudflare for a day.
      .../** @type {any} */ ({ cf: { cacheEverything: true, cacheTtl: 86_400 } }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (found?.ok && found.headers.get('content-type') === 'image/jpeg')
      return new Response(found.body, {
        headers: {
          'content-type': 'image/jpeg',
          'cache-control': 'public, max-age=86400',
          'x-content-type-options': 'nosniff',
          'cross-origin-resource-policy': 'same-site',
        },
      });
  }
  return new Response(null, { status: 404, headers: { 'cache-control': 'max-age=300' } });
}
