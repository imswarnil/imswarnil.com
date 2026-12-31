/**
 * What the owner sets in the console for each collection and for the site, with what holds until
 * then. An answer that is older, newer or broken never breaks a page: whatever does not fit is left
 * out, and the default stands.
 */
const COMMON = {
  title: '',
  line: '',
  order: 'own',
  shape: 'grid',
  ads: true,
  share: true,
  comments: true,
};
export const HOME_PARTS = [
  'videos',
  'writing',
  'courses',
  'who',
  'follow',
  'answers',
  'projects',
  'travel',
  'account',
];
export const DEFAULTS = {
  video: {
    ...COMMON,
    counts: true,
    youtubeComments: true,
    subscribe: true,
    askTitle: '',
    askLine: '',
  },
  course: { ...COMMON, progress: true, level: true },
  project: { ...COMMON, facts: true, repo: true },
  trip: { ...COMMON, order: 'newest', map: true, spent: true },
  answer: {
    ...COMMON,
    order: 'newest',
    shape: 'rows',
    askTitle: '',
    askLine: '',
    asking: true,
  },
  site: {
    ads: true,
    adClient: 'ca-pub-1291242080282540',
    adUnits: { display: '', article: '', feed: '' },
    /** The places that are off. */
    adPlaces: /** @type {string[]} */ ([]),
    home: HOME_PARTS.map((id) => ({ id, on: true })),
  },
};
/** @typedef {typeof DEFAULTS} All */
const SHAPES = ['grid', 'large', 'rows'];

/** @template {keyof All} K @param {K} which @param {any} given @returns {All[K]} */
export function settled(which, given) {
  /** @type {any} */
  const all = structuredClone(DEFAULTS[which]);
  for (const [name, value] of Object.entries(all)) {
    const mine = given?.[name];
    if (typeof value !== 'object' && typeof mine === typeof value) all[name] = mine;
  }
  if (which !== 'site') {
    if (!SHAPES.includes(all.shape)) all.shape = 'grid';
    return all;
  }
  if (!/^ca-pub-\d{10,20}$/.test(all.adClient)) all.adClient = DEFAULTS.site.adClient;
  for (const name of Object.keys(all.adUnits)) {
    const unit = String(given?.adUnits?.[name] ?? '');
    if (/^\d{6,20}$/.test(unit)) all.adUnits[name] = unit;
  }
  if (Array.isArray(given?.adPlaces))
    all.adPlaces = given.adPlaces.filter((/** @type {any} */ id) => typeof id === 'string');
  if (Array.isArray(given?.home)) {
    const known = given.home.filter(
      (/** @type {any} */ part, /** @type {number} */ i, /** @type {any[]} */ list) =>
        HOME_PARTS.includes(part?.id) && list.findIndex(({ id }) => id === part.id) === i,
    );
    // A part that is newer than what was saved comes last, and shows.
    const rest = all.home.filter(
      (/** @type {any} */ part) => !known.some((/** @type {any} */ { id }) => id === part.id),
    );
    all.home = [
      ...known.map((/** @type {any} */ { id, on }) => ({ id, on: on !== false })),
      ...rest,
    ];
  }
  return all;
}

/** @template {{ at?: string, updatedAt: string, title: string }} T @param {T[]} works @param {string} order */
export const ordered = (works, order) =>
  order === 'own'
    ? works
    : works.toSorted((a, b) =>
        order === 'name'
          ? a.title.localeCompare(b.title)
          : (b.at ?? b.updatedAt).localeCompare(a.at ?? a.updatedAt) *
            (order === 'oldest' ? -1 : 1),
      );

/** @typedef {{ id: string, name: string, address: string }} Place */
/**
 * Where the owner can be followed, as it is set in the console under Setup. Undefined when it is not
 * known: the links the site was built with stand then. An empty list means that none is to be shown.
 * @param {any} given @returns {Place[] | undefined}
 */
export function places(given) {
  if (!Array.isArray(given?.links)) return undefined;
  return given.links.filter(
    (/** @type {any} */ one) =>
      /^[a-z]{1,20}$/.test(one?.id ?? '') &&
      typeof one.name === 'string' &&
      one.name.length <= 40 &&
      typeof one.address === 'string' &&
      /^https:\/\/[^\s"'<>]{4,300}$/.test(one.address),
  );
}

/**
 * The words and the picture of the first page for search and for a shared link. Only what is filled in:
 * the rest stays as the site was built. @param {any} given @returns {{ title: string, line: string, picture: string }}
 */
export function searchWords(given) {
  /** @param {unknown} words @param {number} most */
  const text = (words, most) => (typeof words === 'string' && words.length <= most ? words.trim() : ''); // prettier-ignore
  const picture = text(given?.picture, 500);
  return {
    title: text(given?.title, 80),
    line: text(given?.line, 300),
    picture: /^https:\/\/library\.imswarnil\.com\/[^\s"'<>]+$/.test(picture) ? picture : '',
  };
}
