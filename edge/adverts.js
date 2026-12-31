/**
 * Adverts of Google AdSense. A place is written only for a kind whose unit number stands in the
 * console, and it stays hidden until the visitor says yes (src/scripts/adverts.ts): before that
 * nothing of Google's is asked for. Only a page that holds a place lets Google's addresses in.
 */
/** @typedef {import('./settings.js').All['site']} Site */
const UNIT = /** @type {const} */ ({
  leaderboard: 'display',
  rectangle: 'display',
  halfpage: 'display',
  article: 'article',
  feed: 'feed',
});

/**
 * @param {keyof typeof UNIT} shape @param {Site} site @param {boolean} [on]  the collection's own switch
 * @param {string} [place]  its name in the console, where it can be switched off by itself
 */
export function advert(shape, site, on = true, place = '') {
  const unit = site.adUnits[UNIT[shape]];
  if (!on || !site.ads || !unit || site.adPlaces.includes(place)) return '';
  return `<aside class="sw-ad sw-ad-${shape}" aria-label="Advertisements" data-sw-ad="${unit}" data-sw-ad-client="${site.adClient}" hidden><span class="sw-ad-says">Advertisements</span><div class="sw-ad-slot"></div></aside>`;
}

const GOOGLE =
  'https://*.googlesyndication.com https://*.doubleclick.net https://*.googleadservices.com https://*.google.com https://*.adtrafficquality.google';
/** @type {Record<string, string>} */
const LETS = {
  'script-src': `${GOOGLE} https://*.gstatic.com`,
  'connect-src': GOOGLE,
  'frame-src': GOOGLE,
  'img-src': 'https:',
};
/** The page's own policy, a little wider, when there is an advert on the page. @param {string} html */
export const letIn = (html) =>
  html.includes(' data-sw-ad="')
    ? html.replace(
        /(<meta http-equiv="content-security-policy" content=")([^"]*)(")/i,
        (_, before, policy, after) => {
          /** @type {string[]} */
          const parts = policy.split(';').map((/** @type {string} */ one) => one.trim());
          for (const [name, hosts] of Object.entries(LETS)) {
            const at = parts.findIndex((one) => one.startsWith(`${name} `));
            if (at < 0) parts.push(`${name} ${hosts}`);
            else parts[at] += ` ${hosts}`;
          }
          return before + parts.filter(Boolean).join('; ') + after;
        },
      )
    : html;

/** An advert between two parts of a long text: before the heading in the middle, never the first. @param {string} words @param {string} ad */
export function inText(words, ad) {
  if (!ad) return words;
  const at = [...words.matchAll(/<h2[ >]/g)].map(({ index }) => index).slice(1);
  if (words.length < 3000 || !at.length) return words;
  const middle = at.reduce((best, one) =>
    Math.abs(one - words.length / 2) < Math.abs(best - words.length / 2) ? one : best,
  );
  return words.slice(0, middle) + ad + words.slice(middle);
}
