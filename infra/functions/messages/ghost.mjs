/**
 * New posts. The blog is a Ghost site of its own, and calls us when a post is published. The call
 * is signed, but only the post's ID, its address and the reasons to keep quiet are taken from it.
 * Everything a reader gets to see is read from the public page.
 *
 * What Ghost sends (6.85, core/server/services/webhooks): the post as JSON, and
 *   X-Ghost-Signature: sha256={hex HMAC of the body and t}, t={milliseconds}
 * It waits two seconds, does not try again, and deletes a webhook that is answered with 410.
 */
import { createHmac } from 'node:crypto';
import { same } from './links.mjs';
import { decode, oneLine } from './youtube.mjs';

export const GHOST = '/api/v1/ghost/published';

/** A signed call is good for this long, so an old one cannot be sent again. */
const CALL_IS_FRESH = 5 * 60_000;
const MAX_PAGE_BYTES = 3_000_000;
/** The owner's ways to keep a post out of the emails: internal tags in Ghost. */
const QUIET_TAGS = ['no-email', 'sample'];

/** @param {unknown} value @returns {value is string} */
export const isPost = (value) => typeof value === 'string' && /^[0-9a-f]{24}$/.test(value);

/**
 * The time in the header, when the header has the right form and is not old. Costs nothing, so it
 * is looked at before the secret is.
 * @param {string | undefined} header @param {Date} now @returns {{ signature: string, t: string } | null}
 */
export function readSignature(header, now) {
  const [, signature, t] = /^sha256=([0-9a-f]{64}), ?t=(\d{13})$/.exec(header ?? '') ?? [];
  if (!signature || Math.abs(now.getTime() - Number(t)) > CALL_IS_FRESH) return null;
  return { signature, t };
}

/** @param {{ signature: string, t: string }} signed @param {Uint8Array} body @param {string} secret */
export const isFromGhost = ({ signature, t }, body, secret) =>
  same(signature, createHmac('sha256', secret).update(body).update(t).digest('hex'));

/**
 * The address of a post at the blog itself, or null. Nothing else is ever fetched.
 * @param {unknown} value @param {string} blog  like https://blog.example.com
 */
export function postAddress(value, blog) {
  if (typeof value !== 'string' || value.length > 1000 || !URL.canParse(value)) return null;
  const { origin, username, password, pathname, search, hash, href } = new URL(value);
  if (origin !== blog || username + password + search + hash !== '') return null;
  // Not the front page, the admin, a preview, or the page of a post that is only an email.
  if (!/^(?:\/[\w.~%-]+)+\/$/.test(pathname) || /^\/(?:ghost|p|email|404)\//.test(pathname))
    return null;
  return href;
}

/**
 * The post in a call, or null when it is not about a published post of this blog. `quiet` says why
 * nobody is told about it.
 * @param {Uint8Array} body @param {string} blog
 * @returns {{ id: string, url: string, quiet: string } | null}
 */
export function readCall(body, blog) {
  /** @type {any} */
  let call;
  try {
    call = JSON.parse(Buffer.from(body).toString('utf8'));
  } catch {
    return null;
  }
  const post = call?.post?.current;
  const url = postAddress(post?.url, blog);
  if (call?.event !== 'post.published' || post?.status !== 'published') return null;
  if (!isPost(post.id) || !url) return null;
  const tags = Array.isArray(post.tags) ? post.tags : null;
  const quiet = !tags
    ? 'no tags'
    : post.visibility !== 'public'
      ? 'members only'
      : (QUIET_TAGS.find((name) =>
          tags.some(
            (/** @type {any} */ tag) =>
              tag?.slug === `hash-${name}` || String(tag?.name).toLowerCase() === `#${name}`,
          ),
        ) ?? '');
  return { id: post.id, url, quiet };
}

/** @typedef {{ title: string, excerpt: string, published: string, open: boolean }} Page */

/** What the page of a post says about itself, or null when it is not one. @param {string} html @returns {Page | null} */
export function readPage(html) {
  const meta = (/** @type {string} */ name) =>
    decode(new RegExp(`<meta property="${name}" content="([^"]*)"`).exec(html)?.[1] ?? '');
  const title = oneLine(meta('og:title'), 150);
  const time = Date.parse(meta('article:published_time'));
  if (meta('og:type') !== 'article' || title === '' || Number.isNaN(time)) return null;
  return {
    title,
    excerpt: oneLine(meta('og:description'), 300),
    published: new Date(time).toISOString(),
    // Ghost puts this where the rest of a post for members would be.
    open: !html.includes('<aside class="gh-post-upgrade-cta"'),
  };
}

/** @param {(url: string, init?: RequestInit) => Promise<Response>} fetch @param {string} blog */
export const makeBlog = (fetch, blog) => ({
  /**
   * The post as a stranger sees it. Throws when it is not there: the queue asks again later.
   * @param {string} url @returns {Promise<Page>}
   */
  async read(url) {
    if (postAddress(url, blog) !== url) throw new Error('Not a post of the blog.');
    const answer = await fetch(url, {
      // A post that has moved is not at the address we would send people to.
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { accept: 'text/html' },
    });
    if (answer.status !== 200 || !answer.body) throw new Error('The post is not there.');
    /** @type {Uint8Array[]} */
    const parts = [];
    let size = 0;
    for await (const part of answer.body) {
      size += part.length;
      if (size > MAX_PAGE_BYTES) throw new Error('The page is too long.');
      parts.push(part);
    }
    const page = readPage(Buffer.concat(parts).toString('utf8'));
    if (!page) throw new Error('This is not a post.');
    return page;
  },
});
