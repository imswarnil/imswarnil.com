/**
 * What the public function answers, with no AWS in it:
 *
 *   GET  /api/v1/go/{message}/{n}/{signature}        a link in an email: count it, send them on
 *   GET  /api/v1/youtube/{channel}/{signature}       YouTube's hub checks that we asked
 *   POST /api/v1/youtube/{channel}/{signature}       YouTube's hub says that a video is out
 *   POST /api/v1/ghost/published                     the blog says that a post was published
 *
 * It cannot reach the people at all: it knows a message by its ID and nothing about who got it.
 * Where a link goes was written down when the message was made. It is never taken from the link, so
 * this cannot be used to send somebody to another site.
 *
 * What counts as a click. Mail filters open the links of an email to check them. These are kept
 * apart, as "robot" clicks: a request that says what it is, a prefetch, a HEAD, and anything in the
 * first 20 seconds after sending. A filter that looks like a normal browser and comes later cannot
 * be told from a person, so the number of clicks is a good guess and not the truth. No IP address
 * and no browser name is kept.
 */
import { GHOST, isFromGhost, readCall, readSignature } from './ghost.mjs';
import { hubSecret, readCallbackPath, readLinkPath } from './links.mjs';
import { isSigned, readFeed, topicOf } from './youtube.mjs';

const MAX_NOTICE_BYTES = 65_536;
const MAX_VIDEOS = 5;
/** Ghost sends a whole post, twice over. */
const MAX_CALL_BYTES = 3_000_000;
const ROBOT =
  /bot\b|crawl|spider|scan|preview|prefetch|monitor|headless|python|curl|wget|java\/|go-http|okhttp|axios|node|proofpoint|mimecast|barracuda|symantec|forcepoint|safelinks|urldefense/i;

/**
 * @typedef {object} Request
 * @property {string} method
 * @property {string} path
 * @property {URLSearchParams} query
 * @property {Record<string, string | undefined>} headers  names in lower case
 * @property {Buffer} body  the bytes as they came: the hub signed those
 *
 * @typedef {{ status: number, headers: Record<string, string>, body: string }} Response
 *
 * @typedef {object} Deps
 * @property {{ link: (id: string, n: number) => Promise<{ url: string, countFrom: string } | null>, click: (id: string, n: number, by: 'person' | 'robot', at: string) => Promise<void> }} store
 * @property {(jobs: Record<string, unknown>[]) => Promise<void>} enqueue
 * @property {string} key
 * @property {{ address: string, secret: () => Promise<string | null> }} blog  no secret: the blog is not listened to
 * @property {() => Date} now
 * @property {(event: string, fields?: Record<string, unknown>) => void} log
 */

/** @param {number} status @param {string} body @returns {Response} */
const plain = (status, body) => ({
  status,
  headers: {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  },
  body,
});

/** @param {string} location @returns {Response} */
export const sendOn = (location) => ({
  status: 303,
  headers: {
    location,
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex',
  },
  body: '',
});

/** @param {Request} request */
export function isRobot({ method, headers }) {
  if (method !== 'GET') return true;
  if (/prefetch|prerender/i.test(`${headers['sec-purpose'] ?? ''} ${headers.purpose ?? ''}`))
    return true;
  const dest = headers['sec-fetch-dest'];
  if (dest !== undefined && dest !== 'document') return true;
  const agent = headers['user-agent'] ?? '';
  return agent === '' || ROBOT.test(agent);
}

/** @param {Request} request @param {Deps} deps @returns {Promise<Response>} */
export async function answer(request, deps) {
  const { method, path } = request;
  if (method === 'GET' || method === 'HEAD') {
    const link = readLinkPath(deps.key, path);
    if (link) return go(link, request, deps);
  }
  if (method === 'POST' && path.replace(/\/$/, '') === GHOST) return published(request, deps);
  const channel = readCallbackPath(deps.key, path);
  if (channel && method === 'GET') return agree(channel, request, deps);
  if (channel && method === 'POST') return notice(channel, request, deps);
  // CloudFront shows the site's own "not found" page for this.
  return plain(404, 'Not found');
}

/** @param {{ id: string, n: number }} link @param {Request} request @param {Deps} deps */
async function go({ id, n }, request, deps) {
  const link = await deps.store.link(id, n);
  if (!link || !URL.canParse(link.url) || new URL(link.url).protocol !== 'https:')
    return plain(404, 'Not found');
  const at = deps.now().toISOString();
  try {
    await deps.store.click(id, n, isRobot(request) || at < link.countFrom ? 'robot' : 'person', at);
  } catch (error) {
    // A count that is lost is no reason to keep somebody from the page they asked for.
    deps.log('click_lost', { error: error instanceof Error ? error.name : 'Error' });
  }
  return sendOn(link.url);
}

/** @param {string} channel @param {Request} request @param {Deps} deps */
async function agree(channel, { query }, deps) {
  if (query.get('hub.mode') === 'denied') {
    deps.log('hub_denied');
    return plain(200, '');
  }
  const challenge = query.get('hub.challenge') ?? '';
  if (
    query.get('hub.mode') !== 'subscribe' ||
    query.get('hub.topic') !== topicOf(channel) ||
    !/^[\x21-\x7e]{1,512}$/.test(challenge)
  )
    return plain(404, 'Not found');
  const seconds = Number(query.get('hub.lease_seconds') ?? '');
  if (Number.isSafeInteger(seconds) && seconds > 0)
    await deps.enqueue([{ kind: 'lease', channel, seconds }]);
  return plain(200, challenge);
}

/** @param {string} channel @param {Request} request @param {Deps} deps */
async function notice(channel, { headers, body }, deps) {
  // The WebSub rules: a notice with a wrong signature is ignored, and the answer does not say so.
  if (
    body.length > MAX_NOTICE_BYTES ||
    !isSigned(headers['x-hub-signature'], body, hubSecret(deps.key, channel))
  ) {
    deps.log('notice_ignored');
    return plain(202, '');
  }
  const videos = readFeed(body.toString('utf8'), channel).slice(0, MAX_VIDEOS);
  if (videos.length > 0) await deps.enqueue(videos.map((video) => ({ kind: 'video', ...video })));
  deps.log('notice', { videos: videos.length });
  return plain(202, '');
}

/**
 * The blog published a post. Whether anybody is told is the worker's to decide. A wrong signature
 * is said, so that the owner sees it beside the webhook in Ghost.
 * @param {Request} request @param {Deps} deps
 */
async function published({ headers, body }, deps) {
  const signed = readSignature(headers['x-ghost-signature'], deps.now());
  const secret = await deps.blog.secret();
  if (!secret) return plain(404, 'Not found');
  if (body.length > MAX_CALL_BYTES || !signed || !isFromGhost(signed, body, secret)) {
    deps.log('call_ignored', { why: 'signature' });
    return plain(401, '');
  }
  const post = readCall(body, deps.blog.address);
  if (post) await deps.enqueue([{ kind: 'post', ...post }]);
  deps.log('call', { post: post !== null, quiet: post?.quiet ?? '' });
  return plain(202, '');
}
