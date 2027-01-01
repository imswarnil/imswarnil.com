/**
 * Where an old address of imswarnil.com is now. The old site was one Ghost blog: its posts moved to
 * the blog, signing in moved to the login, and the rest stays. Read by the site's Worker, and by
 * the small one that stands at www (www.js), so that an old post is one step away from either.
 */
const BLOG = 'https://blog.imswarnil.com';

/** [what fits, where it goes, how]. The first that fits is used. "$1" is the part in brackets. */
const RULES = /** @type {[RegExp, string, (301 | 302)?][]} */ ([
  // This site's own, under older names
  [/^\/privacy-policy\/?$/, 'HOME/privacy/'],
  [/^\/terms-and-conditions?\/?$/, 'HOME/terms/'],
  [/^\/ads-txt\/?$/, 'HOME/ads.txt'],
  [/^\/watch(?:\/videos|\/shorts)?\/?$/, 'HOME/videos/'],

  // The first videos had a post each on the oldest blog. Now there is a page with both, and new posts
  [/^\/i-want-to-become-youtuber\/?$/, `${BLOG}/blog/why-i-want-to-become-a-youtuber/`],
  [/^\/(?:going-bangalore-for-job|bangalore-job-hunt)\/?$/, 'HOME/videos/'],
  [
    // The second one is in a comment under the first video, where it cannot be found by us again.
    /^\/(?:how-is-the-life-of-job-seeker-in-bangalore|can-i-get-job-in-bangalore)\/?$/,
    `${BLOG}/blog/best-city-for-freshers-to-get-a-job/`,
  ],
  [/^\/membership\/?$/, `${BLOG}/membership/`],

  // The blog: addresses that are about all of it
  [/^\/(?:blog|newsletters|archive|lessons|sitemap)\/?$/, `${BLOG}/`],
  // These two are pages of this site as soon as there is one trip or one answer: only for now.
  [/^\/(?:travel|answers)\/?$/, `${BLOG}/`, 302],
  [/^\/(?:(?:archive|blog)\/)?(?:rss|feed)\/?$/, `${BLOG}/rss/`],
  [/^\/now\/?$/, `${BLOG}/now/`],
  [/^\/(tag\/[^/]+)\/?$/, `${BLOG}/$1/`],
  [/^\/(?:as|author)\/([^/]+)\/?$/, `${BLOG}/author/$1/`],
  // and one post each: on the blog every post is at /blog/its-name/, whatever list it was in here
  [/^\/(?:courses\/[^/]+|watch\/(?:videos|shorts))\/([^/]+)\/?$/, `${BLOG}/blog/$1/`],
  [/^\/(?:blog|projects|travel|newsletters|answers|courses)\/([^/]+)\/?$/, `${BLOG}/blog/$1/`],

  // Pictures linked from elsewhere, and links in emails that were sent long ago
  [/^\/content\/(.+)$/, `${BLOG}/content/$1`],
  [/^\/unsubscribe\/?$/, `${BLOG}/unsubscribe/`, 302],
  [/^\/members\/(.*)$/, `${BLOG}/members/$1`, 302],
  [/^\/ghost(?:\/.*)?$/, `${BLOG}/ghost/`, 302],
]);
export const LOGIN = /^\/(signin|login|signup|reset|account)\/?$/;

/**
 * @param {URL} url
 * @param {{ home: string, login?: string }} where the site's own address, and the login's page there
 * @returns {{ to: string, status: 301 | 302 } | null}
 */
export function moved(url, { home, login }) {
  const page = LOGIN.exec(url.pathname)?.[1];
  if (page) {
    // Not for good: while there is no login here, only the blog has an account to sign in to.
    if (!login) {
      const door = { signin: 'sign-in', login: 'sign-in', signup: 'sign-up', account: 'account' }[
        page
      ];
      return door ? { to: `${BLOG}/${door}/`, status: 302 } : null;
    }
    if (page === 'account') return { to: `${new URL(login).origin}/dashboard/`, status: 302 };
    // The login's own page: its Worker stands in front of this one and has it.
    if (page === 'login') return null;
    const to = new URL(`${login}/${page === 'signin' ? '' : `${page}/`}`);
    // Older links say "next" as a path. The login decides by itself whether it goes there.
    const next = url.searchParams.get('next') ?? '';
    if (/^\/(?![/\\])/.test(next)) to.searchParams.set('next', new URL(next, home).href);
    return { to: to.href, status: 302 };
  }
  for (const [fits, goes, status = 301] of RULES) {
    if (!fits.test(url.pathname)) continue;
    const to = url.pathname.replace(fits, goes).replace(/^HOME/, home);
    return { to: to + url.search, status };
  }
  return null;
}
