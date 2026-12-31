// The way of a trip as a drawing: which piece of the world to show, the countries in it, and its stops.
// Only numbers and paths, so the console and the site can both draw it, and the tests can run it.
import { HIGH, SHAPES, spot, WIDE } from './world.js';

/** How far the outline of a country reaches. @param {string} path */
const reach = (path) => {
  let [x, y, left, top, right, low] = [0, 0, Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of path.split('M').slice(1)) {
    const numbers = (ring.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    for (let i = 0; i + 1 < numbers.length; i += 2) {
      [x, y] = i ? [x + numbers[i], y + numbers[i + 1]] : [numbers[0], numbers[1]];
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      low = Math.max(low, y);
    }
  }
  return [left, top, right, low];
};
/** @type {Map<string, number[]>} */
const reaches = new Map();
const round = (/** @type {number} */ n) => Math.round(n * 100) / 100;

/**
 * @param {{ name: string, lat: number | null, lng: number | null }[]} stops
 * @param {{ ratio?: number, least?: number, words?: number }} [how]  ratio: how wide against how high; least: how
 *   close it may get; words: how many lines of its names would fit across it, so more makes them smaller
 */
export const routeOf = (stops, { ratio = 2, least = 60, words = 34 } = {}) => {
  const points = stops.flatMap(({ name, lat, lng }, at) => {
    if (lat === null || lng === null || lat === undefined || lng === undefined) return [];
    const [x, y] = spot(lng, lat);
    return [{ name, at, x: round(x), y: round(y) }];
  });
  if (!points.length) return null;
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, low] = [Math.min(...ys), Math.max(...ys)];
  const w = Math.min(Math.max((right - left) * 1.5, (low - top) * 1.6 * ratio, least), WIDE);
  const h = Math.min(w / ratio, HIGH);
  const from = (
    /** @type {number} */ middle,
    /** @type {number} */ size,
    /** @type {number} */ most,
  ) =>
    // prettier-ignore
    Math.min(Math.max(middle - size / 2, 0), Math.max(0, most - size));
  const box = [from((left + right) / 2, w, WIDE), from((top + low) / 2, h, HIGH), w, h].map(round);
  const land = Object.entries(SHAPES).flatMap(([code, path]) => {
    if (!reaches.has(code)) reaches.set(code, reach(path));
    const [a, b, c, d] = /** @type {number[]} */ (reaches.get(code));
    const seen = c >= box[0] && a <= box[0] + w && d >= box[1] && b <= box[1] + h;
    return seen ? [{ code: code.startsWith('-') ? '' : code, path }] : [];
  });
  // A name is written where there is room for it: beside its dot, and never over another name.
  const size = round(w / words);
  /** @type {number[][]} */
  const taken = [];
  const dot = round(w / words / 3.8);
  const dots = points.map(({ x, y }) => [x - dot, y - dot, x + dot, y + dot]);
  const named = points.map((one, i) => {
    if (points.findIndex(({ name }) => name === one.name) < i) return { ...one, label: null };
    const long = one.name.length * size * 0.56;
    const spots = [
      [one.x + size * 0.7, one.y + size * 0.35, 'start'],
      [one.x - size * 0.7, one.y + size * 0.35, 'end'],
      [one.x, one.y - size * 0.8, 'middle'],
      [one.x, one.y + size * 1.5, 'middle'],
    ];
    for (const [x, y, side] of /** @type {[number, number, string][]} */ (spots)) {
      const at = side === 'start' ? x : side === 'end' ? x - long : x - long / 2;
      const room = [at, y - size, at + long, y + size * 0.25];
      const inside = room[0] > box[0] && room[2] < box[0] + w && room[1] > box[1] && room[3] < box[1] + h; // prettier-ignore
      const others = dots.filter((_, at) => points[at].name !== one.name);
      const free = [...taken, ...others].every((b) => room[2] < b[0] || room[0] > b[2] || room[3] < b[1] || room[1] > b[3]); // prettier-ignore
      if (!inside || !free) continue;
      taken.push(room);
      return { ...one, label: { x: round(x), y: round(y), side } };
    }
    return { ...one, label: null };
  });
  // Each leg bends a little, so that there and back are two lines.
  const line = points
    .map(({ x, y }, i) => {
      if (!i) return `M${x} ${y}`;
      const a = points[i - 1];
      const [cx, cy] = [(a.x + x) / 2 + (a.y - y) * 0.14, (a.y + y) / 2 + (x - a.x) * -0.14];
      return `Q${round(cx)} ${round(cy)} ${x} ${y}`;
    })
    .join('');
  return { box, land, points: named, line, size, dot };
};

/** "3 places in 2 countries", "5 days". @param {{ began?: string, ended?: string, stops?: { name: string, country: string }[] }} trip */
export const tripFacts = ({ began = '', ended = '', stops = [] }) => ({
  days: began ? Math.round((Date.parse(ended || began) - Date.parse(began)) / 86_400_000) + 1 : 0,
  places: new Set(stops.map(({ name }) => name)).size,
  countries: new Set(stops.map(({ country }) => country).filter(Boolean)).size,
});

/** A place out of a link of Google Maps or OpenStreetMap, or "47.49, 19.04". @param {string} text */
export const degreesIn = (text) => {
  const found =
    /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/.exec(text) ??
    /@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/.exec(text) ??
    /#map=\d+\/(-?\d{1,2}(?:\.\d+)?)\/(-?\d{1,3}(?:\.\d+)?)/.exec(text) ??
    /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!found) return null;
  const [lat, lng] = [Number(found[1]), Number(found[2])];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
};
