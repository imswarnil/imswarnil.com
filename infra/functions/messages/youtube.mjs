/**
 * New videos, in two ways: YouTube's hub calls us (WebSub), and once a day the channel's public
 * feed is read in case a call was missed. Both give the same Atom entries. No API key is needed.
 * https://developers.google.com/youtube/v3/guides/push_notifications
 */
import { createHmac } from 'node:crypto';
import { same } from './links.mjs';

const HUB = 'https://pubsubhubbub.appspot.com/subscribe';
/** Ten days. The hub may give less, and says how much when it checks the address. */
const LEASE_SECONDS = 864_000;
const MAX_FEED_BYTES = 1_000_000;

/** @param {unknown} value @returns {value is string} */
export const isChannel = (value) =>
  typeof value === 'string' && /^UC[A-Za-z0-9_-]{22}$/.test(value);
/** @param {unknown} value @returns {value is string} */
export const isVideo = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value);

/** @param {string} channel */
export const topicOf = (channel) =>
  `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${channel}`;
/** @param {string} id */
export const watchAddress = (id) => `https://www.youtube.com/watch?v=${id}`;

/** @typedef {{ channel: string, id: string, title: string, published: string }} Video */

/** @type {Record<string, string>} */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** @param {string} text */
export const decode = (text) =>
  text.replace(
    /&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos));/g,
    (_, dec, hex, name) => {
      if (name) return ENTITIES[name];
      const point = dec ? Number(dec) : parseInt(hex, 16);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
    },
  );

/** One line, no control characters: it becomes the subject of an email. @param {string} text @param {number} max */
export function oneLine(text, max) {
  const line = text
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const letters = [...line];
  return letters.length > max
    ? `${letters
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : line;
}

/** The videos in an Atom feed. Entries that are not whole, or are about another channel, are left out. @param {string} xml @param {string} channel @returns {Video[]} */
export function readFeed(xml, channel) {
  /** @type {Video[]} */
  const videos = [];
  for (const [, entry] of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/g)) {
    const field = (/** @type {string} */ name) =>
      decode(new RegExp(`<${name}>([^<]*)</${name}>`).exec(entry)?.[1] ?? '').trim();
    const id = field('yt:videoId');
    const title = oneLine(field('title'), 100);
    const time = Date.parse(field('published'));
    if (!isVideo(id) || title === '' || Number.isNaN(time)) continue;
    if (field('yt:channelId') !== channel) continue;
    videos.push({ channel, id, title, published: new Date(time).toISOString() });
  }
  return videos;
}

/** Did the hub sign this? @param {string | undefined} header @param {Uint8Array} body @param {string} secret */
export function isSigned(header, body, secret) {
  const found = /^(sha1|sha256|sha384|sha512)=([0-9a-f]+)$/i.exec(header ?? '');
  if (!found) return false;
  const expected = createHmac(found[1].toLowerCase(), secret).update(body).digest('hex');
  return same(found[2].toLowerCase(), expected);
}

/** @param {(url: string, init?: RequestInit) => Promise<Response>} fetch */
export const makeYoutube = (fetch) => ({
  /** Ask the hub to call us. It then checks the address by calling it. @param {{ channel: string, callback: string, secret: string }} input */
  async subscribe({ channel, callback, secret }) {
    const answer = await fetch(HUB, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        'hub.mode': 'subscribe',
        'hub.topic': topicOf(channel),
        'hub.callback': callback,
        'hub.verify': 'async',
        'hub.secret': secret,
        'hub.lease_seconds': String(LEASE_SECONDS),
      }),
    });
    if (!answer.ok) throw new Error('The hub said no.');
  },

  /** @param {string} channel */
  async feed(channel) {
    const answer = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channel}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!answer.ok) throw new Error('No feed.');
    const xml = await answer.text();
    if (xml.length > MAX_FEED_BYTES) throw new Error('The feed is too long.');
    return readFeed(xml, channel);
  },
});
