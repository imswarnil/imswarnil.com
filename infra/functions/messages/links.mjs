/**
 * Everything that is signed: the links in emails, the address YouTube's hub calls, and the secret
 * the hub signs its notices with. All of it comes from one random key, which the worker makes on
 * its first run and which only the worker and the public function can read (see aws.mjs).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const GO = '/api/v1/go';
export const YOUTUBE = '/api/v1/youtube';

/** @param {string} key @param {string[]} parts */
const mac = (key, parts) => createHmac('sha256', key).update(parts.join('\n'), 'utf8').digest();

/** 128 bits are enough: a wrong guess costs a request each. @param {string} key @param {string[]} parts */
const sign = (key, ...parts) => mac(key, parts).subarray(0, 16).toString('base64url');

/** Compares without telling, by its time, how much was right. @param {string} a @param {string} b */
export function same(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The path of link number n of a message. It says which link, never where it goes. @param {string} key @param {string} id @param {number} n */
export const linkPath = (key, id, n) => `${GO}/${id}/${n}/${sign(key, 'go', id, String(n))}`;

/** @param {string} key @param {string} path @returns {{ id: string, n: number } | null} */
export function readLinkPath(key, path) {
  const found = /^\/api\/v1\/go\/([0-9a-f]{32})\/([1-9]\d?)\/([A-Za-z0-9_-]{22})\/?$/.exec(path);
  if (!found) return null;
  const [, id, n, signature] = found;
  return same(signature, sign(key, 'go', id, n)) ? { id, n: Number(n) } : null;
}

/**
 * Where the hub calls. The last part cannot be guessed, so nobody else can ask the hub to replace
 * our subscription with one of their own.
 * @param {string} key @param {string} channel
 */
export const callbackPath = (key, channel) =>
  `${YOUTUBE}/${channel}/${sign(key, 'youtube', channel)}`;

/** @param {string} key @param {string} path @returns {string | null} the channel */
export function readCallbackPath(key, path) {
  const found = /^\/api\/v1\/youtube\/(UC[A-Za-z0-9_-]{22})\/([A-Za-z0-9_-]{22})\/?$/.exec(path);
  if (!found) return null;
  return same(found[2], sign(key, 'youtube', found[1])) ? found[1] : null;
}

/** What the hub signs its notices with. @param {string} key @param {string} channel */
export const hubSecret = (key, channel) => mac(key, ['hub', channel]).toString('hex');
