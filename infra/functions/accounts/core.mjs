/**
 * Accounts and the admin panel: the rules, with no AWS in them (see cognito.mjs for that).
 *
 * Passwords are checked and kept by Amazon Cognito; this code passes them on and never stores or
 * logs one. A signed-in browser holds two cookies that no script on the page can read. The admin
 * routes ask three things on every request: is the session real, is the person in the "admin"
 * group, and is a second step (an authenticator app) switched on for them. Nothing here can put
 * anybody in that group: the owner does it by hand, in AWS.
 *
 * CloudFront replaces 403 and 404 with the site's own page, so a refusal is always 401.
 */
import { cleanAddress } from '../newsletter/core.mjs';

export const ADMIN_GROUP = 'admin';
const BASE = '/api/v1';
const MAX_BYTES = 8192;
const HOUR = 3600;
const MONTH = 30 * 24 * HOUR;

/**
 * @typedef {import('../newsletter/core.mjs').Request} Request
 * @typedef {{ status: number, headers: Record<string, string>, cookies: string[], body: string }} Answer
 * @typedef {{ access: string, refresh?: string }} Tokens
 * @typedef {{ email: string, groups: string[], secondStep: boolean }} User
 *
 * @typedef {object} Users  every method throws an error whose `reason` is one of REASONS
 * @property {(email: string, password: string) => Promise<void>} signUp
 * @property {(email: string, code: string) => Promise<void>} confirm
 * @property {(email: string) => Promise<void>} resend
 * @property {(email: string, password: string) => Promise<Tokens | { session: string }>} logIn
 *   a session instead of tokens means the authenticator code is still to come
 * @property {(email: string, session: string, code: string) => Promise<Tokens>} logInCode
 * @property {(refresh: string) => Promise<Tokens | null>} renew
 * @property {(access: string) => Promise<User | null>} check  null for anything not valid here
 * @property {(refresh: string) => Promise<void>} logOut
 * @property {(email: string) => Promise<void>} forgot
 * @property {(email: string, code: string, password: string) => Promise<void>} reset
 * @property {(access: string) => Promise<string>} startSecondStep  the key for the app
 * @property {(access: string, code: string) => Promise<void>} finishSecondStep
 *
 * @typedef {object} People
 * @property {(cursor?: string) => Promise<{ people: { id: string, email: string, createdAt: string, welcomed: boolean }[], next?: string }>} list
 * @property {(id: string) => Promise<void>} remove
 *
 * @typedef {object} Deps
 * @property {Users} users
 * @property {People} [people]  only the admin function has it
 * @property {{ secureCookies: boolean }} settings
 * @property {(event: string, fields?: Record<string, unknown>) => void} log
 */

/** What can go wrong, as the page is told it. */
export const REASONS = ['wrong', 'code', 'password', 'unconfirmed', 'slow', 'failed'];

export class AccountError extends Error {
  /** @param {string} reason */
  constructor(reason) {
    super(reason);
    this.name = 'AccountError';
    this.reason = reason;
  }
}

/** @param {number} status @param {Record<string, unknown>} data @param {string[]} [cookies] @returns {Answer} */
const json = (status, data, cookies = []) => ({
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  cookies,
  body: JSON.stringify(data),
});
/** @param {string} error @param {number} [status] @param {string[]} [cookies] */
const refuse = (error, status = 400, cookies = []) => json(status, { ok: false, error }, cookies);

// ---- cookies -------------------------------------------------------------------------------

/** "__Host-" makes the browser insist on HTTPS, this host and the whole site. @param {Deps} deps @param {string} name */
const cookieName = (deps, name) => (deps.settings.secureCookies ? `__Host-${name}` : name);

/** @param {Deps} deps @param {string} name @param {string} value @param {number} seconds */
const cookie = (deps, name, value, seconds) =>
  `${cookieName(deps, name)}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${
    deps.settings.secureCookies ? '; Secure' : ''
  }`;

/** @param {Deps} deps @param {Tokens} tokens */
const sessionCookies = (deps, { access, refresh }) => [
  cookie(deps, 'access', access, HOUR),
  ...(refresh ? [cookie(deps, 'refresh', refresh, MONTH)] : []),
];
/** @param {Deps} deps */
const noCookies = (deps) => [cookie(deps, 'access', '', 0), cookie(deps, 'refresh', '', 0)];

/** @param {Request} request @param {Deps} deps @param {string} name */
function readCookie(request, deps, name) {
  const wanted = `${cookieName(deps, name)}=`;
  const found = (request.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(wanted));
  return found?.slice(wanted.length) || undefined;
}

/**
 * Who is asking, or null. A session older than an hour is renewed on the way.
 * @param {Request} request @param {Deps} deps
 * @returns {Promise<{ user: User, access: string, cookies: string[] } | null>}
 */
async function whoIs(request, deps) {
  const access = readCookie(request, deps, 'access');
  if (access) {
    const user = await deps.users.check(access);
    if (user) return { user, access, cookies: [] };
  }
  const refresh = readCookie(request, deps, 'refresh');
  const tokens = refresh ? await deps.users.renew(refresh) : null;
  const user = tokens ? await deps.users.check(tokens.access) : null;
  if (!tokens || !user) return null;
  return { user, access: tokens.access, cookies: sessionCookies(deps, tokens) };
}

/** @param {User} user */
const isAdmin = (user) => user.groups.includes(ADMIN_GROUP);
/** @param {User} user */
const describe = (user) => ({
  ok: true,
  email: user.email,
  admin: isAdmin(user),
  secondStep: user.secondStep,
});

// ---- reading a request ---------------------------------------------------------------------

/** Only this site's own pages can change anything. @param {Request} request @returns {Record<string, unknown> | null} */
function readBody(request) {
  const from = request.headers['sec-fetch-site'];
  if (from !== undefined && from !== 'same-origin') return null;
  // A page elsewhere cannot send this type without asking first, and the answer to that is no.
  if (!(request.headers['content-type'] ?? '').toLowerCase().startsWith('application/json'))
    return null;
  if (Buffer.byteLength(request.body) > MAX_BYTES) return null;
  try {
    const data = JSON.parse(request.body);
    return data !== null && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}
/** @param {unknown} value */
const password = (value) =>
  typeof value === 'string' && value.length >= 1 && value.length <= 256 ? value : null;
/** @param {unknown} value */
const sixDigits = (value) =>
  typeof value === 'string' && /^\d{6}$/.test(value.trim()) ? value.trim() : null;

// ---- the routes ----------------------------------------------------------------------------

/**
 * @param {Request} request @param {Deps} deps
 * @returns {Promise<Answer>}
 */
export async function handle(request, deps) {
  const path = request.path.replace(/\/+$/, '');
  try {
    if (path.startsWith(`${BASE}/admin/`)) return await admin(request, deps, path);
    return await account(request, deps, path);
  } catch (error) {
    if (error instanceof AccountError) return refuse(error.reason);
    deps.log('failed', { error: error instanceof Error ? error.name : 'Error' });
    return refuse('failed', 500);
  }
}

/** @param {Request} request @param {Deps} deps @param {string} path @returns {Promise<Answer>} */
async function account(request, deps, path) {
  const { users } = deps;
  if (path === `${BASE}/auth/me` && request.method === 'GET') {
    const who = await whoIs(request, deps);
    return who ? json(200, describe(who.user), who.cookies) : json(200, { ok: false });
  }
  if (request.method !== 'POST') return refuse('failed', 405);
  const data = readBody(request);
  if (!data) return refuse('failed');

  const email = cleanAddress(data.email)?.toLowerCase();
  const secret = password(data.password);
  const code = sixDigits(data.code);

  switch (path) {
    case `${BASE}/auth/signup`:
      if (!email || !secret) return refuse('wrong');
      await users.signUp(email, secret);
      deps.log('account_new');
      return json(200, { ok: true });
    case `${BASE}/auth/confirm`:
      if (!email || !code) return refuse('code');
      await users.confirm(email, code);
      return json(200, { ok: true });
    case `${BASE}/auth/resend`:
      if (!email) return refuse('wrong');
      await users.resend(email);
      return json(200, { ok: true });
    case `${BASE}/auth/login`: {
      if (!email || !secret) return refuse('wrong');
      const result = await users.logIn(email, secret);
      if ('session' in result)
        return json(200, { ok: true, next: 'code', session: result.session });
      return json(200, { ok: true }, sessionCookies(deps, result));
    }
    case `${BASE}/auth/login-code`: {
      const session = typeof data.session === 'string' ? data.session : '';
      if (!email || !code || !session) return refuse('code');
      return json(
        200,
        { ok: true },
        sessionCookies(deps, await users.logInCode(email, session, code)),
      );
    }
    case `${BASE}/auth/forgot`:
      if (!email) return refuse('wrong');
      await users.forgot(email);
      return json(200, { ok: true });
    case `${BASE}/auth/reset`:
      if (!email || !code) return refuse('code');
      if (!secret) return refuse('password');
      await users.reset(email, code, secret);
      return json(200, { ok: true });
    case `${BASE}/auth/logout`: {
      const refresh = readCookie(request, deps, 'refresh');
      if (refresh) await users.logOut(refresh).catch(() => deps.log('logout_failed'));
      return json(200, { ok: true }, noCookies(deps));
    }
    case `${BASE}/auth/second-step`: {
      const who = await whoIs(request, deps);
      if (!who) return refuse('wrong', 401);
      if (!code)
        return json(200, { ok: true, key: await users.startSecondStep(who.access) }, who.cookies);
      await users.finishSecondStep(who.access, code);
      deps.log('second_step_on');
      return json(200, { ok: true }, who.cookies);
    }
    default:
      return refuse('failed', 404);
  }
}

/** @param {Request} request @param {Deps} deps @param {string} path @returns {Promise<Answer>} */
async function admin(request, deps, path) {
  const who = await whoIs(request, deps);
  if (!who || !isAdmin(who.user) || !deps.people) {
    deps.log('admin_refused');
    return refuse('wrong', 401);
  }
  if (!who.user.secondStep) return refuse('second-step', 401, who.cookies);

  if (path === `${BASE}/admin/people` && request.method === 'GET') {
    const cursor = request.query.get('next') ?? '';
    const page = await deps.people.list(/^[0-9a-f]{64}$/.test(cursor) ? cursor : undefined);
    return json(200, { ok: true, ...page }, who.cookies);
  }
  if (path === `${BASE}/admin/people/remove` && request.method === 'POST') {
    const id = readBody(request)?.id;
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) return refuse('failed');
    await deps.people.remove(id);
    deps.log('admin_removed_person');
    return json(200, { ok: true }, who.cookies);
  }
  return refuse('failed', 404);
}
