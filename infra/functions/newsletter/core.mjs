/**
 * The newsletter's rules, with no AWS in them: what a request may do, and what it gets back.
 * Everything that touches a service comes in through `deps` (see aws.mjs), so every rule here
 * is tested without one (infra/test/newsletter.test.ts).
 *
 * The sign-up is a single step, as the owner asked on 2026-12-29: an address is typed, it is
 * kept, and one welcome email goes out. What stands in for the confirmation step:
 *
 *   - the answer is the same whether or not the address was already on the list, so the form
 *     cannot be used to find out who reads the newsletter
 *   - an address gets a welcome email once, however often it is typed
 *   - a daily cap on welcome emails, so the form cannot send mail without end
 *   - a hidden field that people leave empty and robots fill in
 *   - a form on another site cannot sign its visitors up. The login of the same stage may
 *   - every email carries a link that deletes the address, and mail programs can press it
 *     themselves (RFC 8058)
 *
 * A note for whoever adds a route: CloudFront replaces any 403 or 404 from here with the site's
 * "not found" page. So an unknown path answers 404 on purpose, and nothing else uses 403 or 404.
 */
import { createHash, ECDH, randomBytes } from 'node:crypto';
import { brokenLinkPage, leavePage } from './pages.mjs';

/** The paths this function answers, without a trailing slash. */
export const ROUTES = {
  subscribe: '/api/v1/subscribe',
  unsubscribe: '/api/v1/unsubscribe',
  pushOn: '/api/v1/push/subscribe',
  pushOff: '/api/v1/push/unsubscribe',
};

/** The site's own pages a form is sent on to. */
export const PAGES = {
  subscribed: '/subscribed/',
  unsubscribed: '/unsubscribed/',
  problem: '/signup-problem/',
};

/** Where a browser's push service may live. Anything else is refused: see isPushEndpoint. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];

const MAX_FORM_BYTES = 2048;
const MAX_JSON_BYTES = 4096;
const LOCAL_PART = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * @typedef {object} Request
 * @property {string} method
 * @property {string} path
 * @property {URLSearchParams} query
 * @property {Record<string, string | undefined>} headers  names in lower case
 * @property {string} body
 *
 * @typedef {object} Response
 * @property {number} status
 * @property {Record<string, string>} headers
 * @property {string} body
 *
 * @typedef {object} Store
 * @property {(item: { id: string, email: string, token: string, createdAt: string }) => Promise<boolean>} addSubscriber
 *   true when the address is new, false when it was already there (nothing is changed then)
 * @property {(id: string, token: string) => Promise<boolean>} removeSubscriber
 * @property {(kind: string, day: string, cap: number) => Promise<boolean>} count
 *   adds one to the day's count and says true, or says false when the cap is reached
 * @property {(item: { id: string, endpoint: string, p256dh: string, auth: string, createdAt: string }) => Promise<void>} addPush
 * @property {(id: string) => Promise<void>} removePush
 *
 * @typedef {object} Mail  used by the community module
 * @property {(message: { to: string, subject: string, text: string, html: string, headers: Record<string, string> }) => Promise<void>} send
 *
 * @typedef {object} Settings
 * @property {string} authorName
 * @property {string} siteName
 * @property {string} contactAddress
 * @property {string | null} siteAddress  like https://example.com, or null while the site is not there yet
 * @property {string | null} loginAddress  the login of this stage. It may add people as well
 * @property {number} welcomeCapPerDay
 * @property {number} pushCapPerDay
 * @property {boolean} pushEnabled
 *
 * @typedef {object} Deps
 * @property {Store} store
 * @property {{ start: (id: string) => Promise<void> }} journeys  the messages module: the welcome emails
 * @property {Settings} settings
 * @property {() => Date} now
 * @property {(event: string, fields?: Record<string, unknown>) => void} log  never given an address or a token
 */

// ---- small parts ---------------------------------------------------------------------------

/** @param {string} value */
export const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex');

/** @returns {string} */
export const newToken = () => randomBytes(24).toString('base64url');

/**
 * An address as it will be kept, or null when it is not one this list can write to.
 * Plain ASCII only: Amazon SES does not send to anything else.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function cleanAddress(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (value.length < 6 || value.length > 254) return null;
  const at = value.lastIndexOf('@');
  if (at < 1) return null;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1).toLowerCase();
  if (local.length > 64 || !LOCAL_PART.test(local)) return null;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((label) => DOMAIN_LABEL.test(label))) return null;
  if (!/^([a-z]{2,}|xn--[a-z0-9-]+)$/.test(/** @type {string} */ (labels.at(-1)))) return null;
  return `${local}@${domain}`;
}

/** The key an address is kept under: capital letters make no second subscriber. @param {string} address */
export const subscriberId = (address) => sha256(address.toLowerCase());

/**
 * Is this the address of a push service a browser really uses? The sender calls every address
 * it is given, so a list that took any address could be pointed at somebody else's server.
 * @param {unknown} value
 */
export function isPushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 1024 || !URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '')
    return false;
  return PUSH_HOSTS.some((host) => host.test(url.hostname));
}

/** @param {unknown} value @param {number} bytes */
function isKey(value, bytes) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  return Buffer.from(value, 'base64url').length === bytes;
}

/** A browser's public key has to be a real point on the curve, or every send to it fails. @param {unknown} value */
function isPublicKey(value) {
  if (!isKey(value, 65)) return false;
  try {
    ECDH.convertKey(/** @type {string} */ (value), 'prime256v1', 'base64url');
    return true;
  } catch {
    return false;
  }
}

/** @param {string} location @returns {Response} */
const sendOn = (location) => ({
  status: 303,
  headers: { location, 'cache-control': 'no-store' },
  body: '',
});

/** @param {number} status @param {Record<string, unknown>} data @returns {Response} */
const json = (status, data) => ({
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(data),
});

/** @param {number} status @param {{ html: string, policy: string }} page @returns {Response} */
const page = (status, { html, policy }) => ({
  status,
  headers: {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': policy,
    // The address of these pages holds the key that deletes a subscriber: it goes nowhere.
    'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex',
  },
  body: html,
});

/** A page on another site tried to send this. Browsers say so themselves. @param {Request} request */
const fromAnotherSite = (request) => request.headers['sec-fetch-site'] === 'cross-site';

/** @param {Request} request @param {string} type */
const hasType = (request, type) =>
  (request.headers['content-type'] ?? '').toLowerCase().split(';')[0].trim() === type;

/** @param {Date} date */
const dayOf = (date) => date.toISOString().slice(0, 10);

// ---- the routes ----------------------------------------------------------------------------

/**
 * @param {Request} request
 * @param {Deps} deps
 * @returns {Promise<Response>}
 */
export async function handle(request, deps) {
  const path = request.path.length > 1 ? request.path.replace(/\/+$/, '') : request.path;
  switch (path) {
    case ROUTES.subscribe:
      return subscribe(request, deps);
    case ROUTES.unsubscribe:
      return unsubscribe(request, deps);
    case ROUTES.pushOn:
      return deps.settings.pushEnabled ? pushOn(request, deps) : notFound();
    case ROUTES.pushOff:
      return deps.settings.pushEnabled ? pushOff(request, deps) : notFound();
    default:
      return notFound();
  }
}

/** CloudFront shows the site's own "not found" page for this. @returns {Response} */
const notFound = () => ({
  status: 404,
  headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  body: 'Not found',
});

/**
 * The site's own form, and the login after it has proven an address. A browser says where a form
 * was sent from: the origin has to be one of these two, to the letter, so no other name under the
 * domain can add anybody. A request that says nothing (the login's own function, an old browser)
 * is taken as before.
 * @param {Request} request @param {Settings} settings
 */
function mayAdd({ headers }, { siteAddress, loginAddress }) {
  const from = headers['sec-fetch-site'];
  if (from === 'same-origin') return true;
  if (headers.origin !== undefined)
    return headers.origin === siteAddress || headers.origin === loginAddress;
  return from !== 'cross-site' && from !== 'same-site';
}

/**
 * The login's page reads the answer or goes on to it, and stands at another address: it is told in
 * JSON when it asks for that, and sent on with the whole address when it does not.
 * @param {Request} request @param {Deps} deps @returns {Promise<Response>}
 */
async function subscribe(request, deps) {
  const { siteAddress, loginAddress } = deps.settings;
  const answer = await add(request, deps);
  if (!loginAddress || request.headers.origin !== loginAddress) return answer;
  const { location = '' } = answer.headers;
  const told = (request.headers.accept ?? '').includes('application/json');
  const reply = told
    ? json(location === PAGES.subscribed ? 200 : 400, { ok: location === PAGES.subscribed })
    : sendOn(`${siteAddress ?? ''}${location}`);
  return {
    ...reply,
    headers: { ...reply.headers, 'access-control-allow-origin': loginAddress, vary: 'Origin' },
  };
}

/** @param {Request} request @param {Deps} deps @returns {Promise<Response>} */
async function add(request, deps) {
  // Somebody opened the form's address in a browser: the form is on the first page.
  if (request.method !== 'POST') return sendOn('/');
  if (!mayAdd(request, deps.settings)) return sendOn(PAGES.problem);
  if (!hasType(request, 'application/x-www-form-urlencoded')) return sendOn(PAGES.problem);
  if (Buffer.byteLength(request.body) > MAX_FORM_BYTES) return sendOn(PAGES.problem);

  const form = new URLSearchParams(request.body);
  // The hidden field. A robot is told it worked, and nothing is kept.
  if ((form.get('website') ?? '') !== '') {
    deps.log('signup_dropped', { why: 'hidden field' });
    return sendOn(PAGES.subscribed);
  }
  const email = cleanAddress(form.get('email'));
  if (!email) return sendOn(PAGES.problem);

  // Without the site's address there is no link to leave by, so nobody is added yet.
  if (!deps.settings.siteAddress) {
    deps.log('signup_not_ready', { why: 'no site address' });
    return sendOn(PAGES.problem);
  }

  const id = subscriberId(email);
  const token = newToken();
  const now = deps.now();
  const isNew = await deps.store.addSubscriber({ id, email, token, createdAt: now.toISOString() });
  if (!isNew) {
    deps.log('signup_again');
    return sendOn(PAGES.subscribed);
  }
  deps.log('signup');

  // From here on the person is on the list. If their emails cannot be started, that is written
  // down and nothing more: they still get the newsletter.
  try {
    if (await deps.store.count('welcome', dayOf(now), deps.settings.welcomeCapPerDay))
      await deps.journeys.start(id);
    else deps.log('welcome_skipped', { why: 'daily cap' });
  } catch (error) {
    deps.log('journey_failed', { error: errorName(error) });
  }
  return sendOn(PAGES.subscribed);
}

/** @param {Request} request @param {Deps} deps @returns {Promise<Response>} */
async function unsubscribe(request, deps) {
  const id = request.query.get('id') ?? '';
  const token = request.query.get('t') ?? '';
  const whole = /^[0-9a-f]{64}$/.test(id) && /^[A-Za-z0-9_-]{16,64}$/.test(token);

  if (request.method === 'GET') {
    // Opening the link deletes nothing: mail scanners open links too. It shows one button.
    return whole ? page(200, leavePage(deps.settings)) : page(400, brokenLinkPage(deps.settings));
  }
  if (request.method !== 'POST') {
    return { status: 405, headers: { allow: 'GET, POST', 'cache-control': 'no-store' }, body: '' };
  }
  if (!whole) return page(400, brokenLinkPage(deps.settings));

  const removed = await deps.store.removeSubscriber(id, token);
  deps.log(removed ? 'left' : 'left_again');
  // A mail program pressing "unsubscribe" itself (RFC 8058) must not be sent on anywhere.
  if (/(^|&)List-Unsubscribe=One-Click(&|$)/.test(request.body)) {
    return {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      body: 'You are off the list.',
    };
  }
  return sendOn(PAGES.unsubscribed);
}

/** @param {Request} request @returns {Record<string, any> | null} */
function jsonBody(request) {
  if (request.method !== 'POST' || fromAnotherSite(request)) return null;
  if (!hasType(request, 'application/json')) return null;
  if (Buffer.byteLength(request.body) > MAX_JSON_BYTES) return null;
  try {
    const data = JSON.parse(request.body);
    return data !== null && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

/** A browser said yes to notifications, and sends where they go. @param {Request} request @param {Deps} deps @returns {Promise<Response>} */
async function pushOn(request, deps) {
  const data = jsonBody(request);
  const endpoint = data?.endpoint;
  const p256dh = data?.keys?.p256dh;
  const auth = data?.keys?.auth;
  if (!isPushEndpoint(endpoint) || !isPublicKey(p256dh) || !isKey(auth, 16)) {
    return json(400, { ok: false });
  }
  const now = deps.now();
  if (!(await deps.store.count('push', dayOf(now), deps.settings.pushCapPerDay))) {
    deps.log('push_skipped', { why: 'daily cap' });
    return json(429, { ok: false });
  }
  await deps.store.addPush({
    id: sha256(endpoint),
    endpoint,
    p256dh,
    auth,
    createdAt: now.toISOString(),
  });
  deps.log('push_on');
  return json(200, { ok: true });
}

/** @param {Request} request @param {Deps} deps @returns {Promise<Response>} */
async function pushOff(request, deps) {
  const endpoint = jsonBody(request)?.endpoint;
  if (!isPushEndpoint(endpoint)) return json(400, { ok: false });
  await deps.store.removePush(sha256(endpoint));
  deps.log('push_off');
  return json(200, { ok: true });
}

/** The kind of an error, never its text: a message can carry an address. @param {unknown} error */
export const errorName = (error) =>
  error instanceof Error ? error.name : typeof error === 'string' ? 'Error' : typeof error;
