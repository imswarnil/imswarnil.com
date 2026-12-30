/**
 * The community's rules, with no AWS in them: comments, the guestbook, likes and dislikes,
 * feedback, contact messages. Everything that touches a service comes in through `deps`
 * (aws.mjs, session.mjs), so every rule here is tested without one (infra/test/community.test.ts).
 *
 *   handle   what a visitor may do (api.mjs)
 *   decide   what the owner's console may do: approve, hide, tick off, delete a person (desk.mjs)
 *
 * What stands against abuse, without a paid product:
 *   - only this site's own pages can send anything, and there is a hidden field robots fill in
 *   - comments need an account with a proven address, and nobody sees one before the owner does
 *   - everything is counted per day, in the table, and has a ceiling (LIMITS)
 *   - text is kept as plain text. Pages must show it as text, never as HTML and never as links
 *   - no IP address and nothing about the browser is looked at or kept
 *
 * CloudFront replaces 403 and 404 with the site's own page, so only an unknown path answers 404
 * and nothing answers 403.
 */
import { randomBytes } from 'node:crypto';
import { cleanAddress, errorName, newToken, sha256 } from '../newsletter/core.mjs';
import { approvedEmail, noticeEmail, receiptEmail, replyEmail } from './email.mjs';
import { donePage, offPage } from './pages.mjs';

export const BASE = '/api/v1/community';
export const GUESTBOOK = 'guestbook';

/** The most of each thing in a day (UTC). A ceiling on harm and cost, far above real use. */
export const LIMITS = {
  commentsPerPerson: 10,
  comments: 200,
  feedback: 100,
  contact: 50,
  reactionsPerPage: 300,
  reactions: 2000,
  /** Emails to the owner. What comes after them still waits in the console. */
  notices: 20,
  /** "Your message arrived": the one email a stranger can make the site send. See contact(). */
  receipts: 20,
  /** Emails about comments, to one person. */
  mailsPerPerson: 10,
};
/** The longest text of each kind, in characters. */
export const LENGTHS = { name: 40, comment: 2000, feedback: 2000, contact: 4000 };
/** A contact message removes itself after this long. */
export const CONTACT_DAYS = 365;

const MAX_BYTES = 40_000; // 4000 characters of Hindi take 36,000 in a form
const DAY = 86_400;
const VISITOR = '__Host-visitor';
const TRIES = 5;

/**
 * @typedef {import('../newsletter/core.mjs').Request} Request
 * @typedef {{ status: number, headers: Record<string, string>, cookies: string[], body: string }} Answer
 * @typedef {'like' | 'dislike' | 'none'} Reaction
 * @typedef {{ like: number, dislike: number, yours: Reaction }} Reactions
 * @typedef {'waiting' | 'shown' | 'hidden'} CommentState
 *
 * @typedef {object} Comment  what a page may show. Never who wrote it, only the name they chose
 * @property {string} id
 * @property {string} at
 * @property {string} name
 * @property {string} text
 * @property {string} [parent]  the comment this one answers
 *
 * @typedef {object} Person  somebody with an account, as this module knows them
 * @property {string} [name]
 * @property {string} [email]
 * @property {string} [mailToken]  the key in the link that stops their emails
 * @property {boolean} mailsOff
 * @property {string} [lastActive]  a day, like 2026-12-29
 *
 * @typedef {object} Store
 * @property {(what: string, period: string, cap: number, days: number) => Promise<boolean>} count
 *   adds one and says true, or says false when the cap is reached. Forgotten `days` later
 * @property {(page: string, options: { after?: string, newest: boolean }) => Promise<{ comments: Comment[], next?: string }>} shown
 * @property {(person: string, page: string) => Promise<(Comment & { state: CommentState })[]>} own
 * @property {(person: string) => Promise<Person | null>} person
 * @property {(item: Comment & { page: string, person: string, email: string, mailToken: string }) => Promise<boolean>} addComment
 *   false when the parent is not there, not shown, or itself an answer
 * @property {(page: string, id: string, person: string) => Promise<boolean>} removeComment
 * @property {(page: string, visitor: string | null) => Promise<Reactions>} reactions
 * @property {(page: string, visitor: string, from: Reaction, to: Reaction) => Promise<boolean>} swapReaction
 *   changes the reaction and the totals together, or nothing: false when it was not `from` any more
 * @property {(item: { id: string, at: string, kind: string, text: string, page?: string }) => Promise<void>} addFeedback
 * @property {(item: { id: string, at: string, name: string, email: string, text: string, expiresAt: number }) => Promise<void>} addContact
 * @property {(person: string, off: boolean) => Promise<void>} setMails
 * @property {(person: string, mailToken: string) => Promise<boolean>} stopMails
 * @property {(person: string, day: string) => Promise<boolean>} active  true when it wrote
 *
 * @typedef {object} DeskStore
 * @property {Store['count']} count
 * @property {Store['person']} person
 * @property {(page: string, id: string, to: 'shown' | 'hidden', at: string) => Promise<{ first: boolean, person: string, parent?: string } | null>} setState
 *   null when there is no such comment or it is in that state already. first: never shown before
 * @property {(page: string, id: string) => Promise<{ person: string, state: CommentState } | null>} comment
 * @property {(kind: 'feedback' | 'contact', id: string) => Promise<boolean>} finish
 * @property {(person: string, email?: string) => Promise<{ comments: number, contacts: number }>} forget
 *
 * @typedef {{ to: string, replyTo?: string, subject: string, text: string, html: string, headers: Record<string, string> }} Message
 * @typedef {{ send: (message: Message) => Promise<void> }} Mail
 *
 * @typedef {object} Settings
 * @property {string} siteName
 * @property {string} siteAddress  like https://example.com
 * @property {string} contactAddress
 * @property {string} authorName
 * @property {string} consoleAddress
 *
 * @typedef {object} Common
 * @property {Mail} mail
 * @property {Settings} settings
 * @property {() => Date} now
 * @property {(event: string, fields?: Record<string, unknown>) => void} log
 *   never given an address, a name, a text, a token or who somebody is
 *
 * @typedef {{ id: string, email: string }} Who
 * @typedef {Common & { store: Store, session: { whoIs: (request: Request) => Promise<{ who: Who, cookies: string[] } | null> } }} Deps
 * @typedef {Common & { store: DeskStore }} DeskDeps
 */

// ---- small parts ---------------------------------------------------------------------------

/** A page's key: its path with no slash at either end. The front page is `home`. @param {unknown} value */
export const pageKey = (value) =>
  typeof value === 'string' && value.length <= 120 && /^[a-z0-9]+(?:[-/][a-z0-9]+)*$/.test(value)
    ? value
    : null;

/** @param {unknown} value */
export const commentId = (value) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z~[0-9a-f]{16}$/.test(value)
    ? value
    : null;

/** Where a comment is on its page: the page gives each one this id. @param {string} id */
export const anchorOf = (id) => `comment-${id.split('~')[1]}`;

/** @param {string} site @param {string} page */
export const pageAddress = (site, page) => `${site}/${page === 'home' ? '' : `${page}/`}`;

/**
 * Plain text as it will be kept, or null. Control characters go, and the ones that turn the
 * direction of the text around it. The joiners stay: Hindi and emoji are written with them.
 * @param {unknown} raw @param {number} longest
 */
export function cleanText(raw, longest) {
  if (typeof raw !== 'string') return null;
  // Half a character (a lone surrogate) cannot be kept as UTF-8, so it goes too.
  const value = raw
    .replace(/\p{Cs}/gu, '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n\t]|[\u202a-\u202e\u2066-\u2069\ufeff]/gu, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // Something to read, not only joiners and spaces.
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(value)) return null;
  return [...value].length <= longest ? value : null;
}

/**
 * The name shown beside a comment. Never an address, and nothing a mail program would
 * turn into a link (name.com).
 * @param {unknown} raw
 */
export function cleanName(raw) {
  const value = cleanText(raw, LENGTHS.name)?.replace(/\s+/g, ' ');
  if (!value || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'’\-\u200c\u200d]*$/u.test(value)) return null;
  return /\.[\p{L}\p{N}]{2}/u.test(value) ? null : value;
}

/** @param {Date} date */
const dayOf = (date) => date.toISOString().slice(0, 10);

/** JSON that is also safe inside a page's <script>. @param {unknown} data */
const safeJson = (data) =>
  JSON.stringify(data).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

/** @param {number} status @param {Record<string, unknown>} data @param {string[]} [cookies] @param {string} [cache] @returns {Answer} */
const json = (status, data, cookies = [], cache = 'no-store') => ({
  status,
  headers: {
    'content-type': 'application/json',
    'cache-control': cache,
    'x-content-type-options': 'nosniff',
  },
  cookies,
  body: safeJson(data),
});

/** @param {{ html: string, policy: string }} page @param {number} [status] @returns {Answer} */
const htmlPage = ({ html, policy }, status = 200) => ({
  status,
  headers: {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': policy,
    'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex',
  },
  cookies: [],
  body: html,
});

/** Why something was refused, and the status it goes with. @type {Record<string, number>} */
const STATUS_OF = { signin: 401, limit: 429, failed: 500 };

/**
 * What a script gets as JSON, a plain form gets as a small page to read (GET .../done).
 * @param {boolean} form @param {string} what  a key of the pages in pages.mjs
 * @param {Record<string, unknown>} [data] @param {string[]} [cookies]
 */
const done = (form, what, data = {}, cookies = []) =>
  form ? sendOn(what, cookies) : json(200, { ok: true, ...data }, cookies);

/** @param {boolean} form @param {string} error @param {string[]} [cookies] */
const refuse = (form, error, cookies = []) =>
  form ? sendOn(error, cookies) : json(STATUS_OF[error] ?? 400, { ok: false, error }, cookies);

/** @param {string} what @param {string[]} cookies @returns {Answer} */
const sendOn = (what, cookies) => ({
  status: 303,
  headers: { location: `${BASE}/done?what=${what}`, 'cache-control': 'no-store' },
  cookies,
  body: '',
});

/**
 * Browsers say which page a request comes from, and no page can change it. It is compared whole:
 * other names under the same domain belong to other programs, so "same site" is not enough.
 * @param {Request} request @param {Settings} settings
 */
const fromThisSite = ({ headers }, { siteAddress }) => headers.origin === siteAddress;

/**
 * A form or JSON, as one flat list of texts.
 * @param {Request} request
 * @returns {{ form: boolean, data: Record<string, unknown> } | null}
 */
function readBody(request) {
  if (Buffer.byteLength(request.body) > MAX_BYTES) return null;
  const type = (request.headers['content-type'] ?? '').toLowerCase().split(';')[0].trim();
  if (type === 'application/x-www-form-urlencoded')
    return { form: true, data: Object.fromEntries(new URLSearchParams(request.body)) };
  if (type !== 'application/json') return null;
  try {
    const data = JSON.parse(request.body);
    return data !== null && typeof data === 'object' && !Array.isArray(data)
      ? { form: false, data }
      : null;
  } catch {
    return null;
  }
}

/** The random number this browser was given when it first reacted, or null. @param {Request} request */
function visitorOf(request) {
  const found = (request.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${VISITOR}=`));
  const value = found?.slice(VISITOR.length + 1) ?? '';
  return /^[A-Za-z0-9_-]{22}$/.test(value) ? value : null;
}

/** Hashed with the page, so the table cannot say what one browser liked elsewhere. @param {string} visitor @param {string} page */
const visitorKey = (visitor, page) => sha256(`${visitor}#${page}`);

/** Send, and write down only the kind of error when it fails: nothing is lost with an email. @param {Common} deps @param {string} what @param {Message} message */
async function trySend(deps, what, message) {
  try {
    await deps.mail.send(message);
    return 1;
  } catch (error) {
    deps.log('mail_failed', { what, error: errorName(error) });
    return 0;
  }
}

/** Tell the owner there is something to look at. @param {Deps} deps @param {Parameters<typeof noticeEmail>[0]} about */
async function tellOwner(deps, about) {
  try {
    if (!(await deps.store.count('notice', dayOf(deps.now()), LIMITS.notices, 2))) return;
    await trySend(deps, 'notice', {
      to: deps.settings.contactAddress,
      replyTo: about.from?.email,
      ...noticeEmail(about, deps.settings),
    });
  } catch (error) {
    // What the visitor sent is kept already. This must not tell them it was not.
    deps.log('mail_failed', { what: 'notice', error: errorName(error) });
  }
}

// ---- what a visitor may do -----------------------------------------------------------------

/**
 * What needs a person is asked for on the login's host (session.mjs), so the site's own pages, and
 * no others, are let read the answers from there.
 * @param {Request} request @param {Deps} deps
 * @returns {Promise<Answer>}
 */
export async function handle(request, deps) {
  const known = fromThisSite(request, deps.settings);
  /** @type {Record<string, string>} */
  const readable = {
    vary: 'Origin',
    ...(known && {
      'access-control-allow-origin': deps.settings.siteAddress,
      'access-control-allow-credentials': 'true',
    }),
  };
  if (request.method === 'OPTIONS')
    return {
      status: known ? 204 : 403,
      headers: {
        ...readable,
        ...(known && {
          'access-control-allow-methods': 'GET, POST',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '7200',
        }),
      },
      cookies: [],
      body: '',
    };
  const answer = await route(request, deps);
  return { ...answer, headers: { ...answer.headers, ...readable } };
}

/**
 * @param {Request} request @param {Deps} deps
 * @returns {Promise<Answer>}
 */
async function route(request, deps) {
  let form = false;
  try {
    const path = request.path.replace(/\/+$/, '');
    const what = path.startsWith(`${BASE}/`) ? path.slice(BASE.length) : '';
    // Mail programs press this one themselves, so it cannot ask where the press came from.
    if (what === '/emails/off') return await emailsOff(request, deps);
    if (request.method === 'GET') return await read(what, request, deps);

    const act = ACTIONS[what];
    if (!act) return json(404, { ok: false, error: 'failed' });
    if (request.method !== 'POST') return json(405, { ok: false, error: 'failed' });
    const body = readBody(request);
    form = body?.form ?? false;
    if (!body || !fromThisSite(request, deps.settings))
      return form ? refuse(true, 'failed') : json(400, { ok: false, error: 'failed' });
    if ((body.data.website ?? '') !== '') {
      // A robot is told it worked, and nothing is kept.
      deps.log('dropped', { why: 'hidden field' });
      return done(form, 'sent');
    }
    return await act({ request, deps, ...body });
  } catch (error) {
    deps.log('failed', { error: errorName(error) });
    return refuse(form, 'failed');
  }
}

/** @param {string} route @param {Request} request @param {Deps} deps @returns {Promise<Answer>} */
async function read(route, request, deps) {
  const page = pageKey(request.query.get('page'));
  switch (route) {
    case '/comments': {
      const after = request.query.get('after');
      const order = request.query.get('order') ?? 'old';
      if (!page || (after !== null && !commentId(after)) || !['old', 'new'].includes(order))
        return json(400, { ok: false, error: 'page' });
      const { comments, next } = await deps.store.shown(page, {
        after: after ?? undefined,
        newest: order === 'new',
      });
      // The same for everybody: no cookie is looked at here, so it may be kept for a minute.
      return json(
        200,
        { ok: true, comments: comments.map(forPage), next: next ?? null },
        [],
        'public, max-age=60',
      );
    }
    case '/reactions': {
      if (!page) return json(400, { ok: false, error: 'page' });
      const visitor = visitorOf(request);
      const found = await deps.store.reactions(page, visitor && visitorKey(visitor, page));
      return json(200, { ok: true, ...found });
    }
    case '/mine': {
      const session = await deps.session.whoIs(request);
      if (!session) return json(200, { ok: false });
      const { who, cookies } = session;
      const [person, comments] = await Promise.all([
        deps.store.person(who.id),
        page ? deps.store.own(who.id, page) : [],
      ]);
      await noteActive(deps, who.id, person);
      return json(
        200,
        {
          ok: true,
          name: person?.name ?? null,
          emails: !person?.mailsOff,
          comments: comments.map((c) => ({ ...forPage(c), state: c.state })),
        },
        cookies,
      );
    }
    case '/done': {
      const shown = donePage(request.query.get('what') ?? '', deps.settings);
      return shown ? htmlPage(shown) : json(404, { ok: false, error: 'failed' });
    }
    default:
      return json(404, { ok: false, error: 'failed' });
  }
}

/** Only these fields ever leave. @param {Comment} comment */
const forPage = ({ id, at, name, text, parent }) => ({
  id,
  anchor: anchorOf(id),
  at,
  name,
  text,
  parent: parent ?? null,
});

/**
 * @typedef {{ request: Request, deps: Deps, form: boolean, data: Record<string, unknown> }} Action
 * @type {Record<string, (action: Action) => Promise<Answer>>}
 */
const ACTIONS = {
  '/comments': (action) => addComment(action, action.data.page),
  '/guestbook': (action) => addComment(action, GUESTBOOK),
  '/comments/delete': deleteComment,
  '/reactions': react,
  '/feedback': feedback,
  '/contact': contact,
  '/emails': setEmails,
};

/** @param {Action} action @param {unknown} where */
async function addComment({ request, deps, form, data }, where) {
  const page = pageKey(where);
  const name = cleanName(data.name);
  const text = cleanText(data.text, LENGTHS.comment);
  const asked = data.parent === undefined || data.parent === '' ? null : data.parent;
  const parent = asked === null ? null : commentId(asked);
  if (!page) return refuse(form, 'page');
  if (!name) return refuse(form, 'name');
  if (!text) return refuse(form, 'text');
  if (asked !== null && !parent) return refuse(form, 'parent');

  const session = await deps.session.whoIs(request);
  if (!session) return refuse(form, 'signin');
  const { who, cookies } = session;
  const now = deps.now();
  const day = dayOf(now);
  if (
    !(await deps.store.count(`comment#${who.id}`, day, LIMITS.commentsPerPerson, 2)) ||
    !(await deps.store.count('comment', day, LIMITS.comments, 2))
  ) {
    deps.log('limit', { what: 'comment' });
    return refuse(form, 'limit', cookies);
  }
  const at = now.toISOString();
  const id = `${at}~${randomBytes(8).toString('hex')}`;
  const kept = await deps.store.addComment({
    page,
    id,
    at,
    name,
    text,
    ...(parent ? { parent } : {}),
    person: who.id,
    email: who.email,
    mailToken: newToken(),
  });
  if (!kept) return refuse(form, 'parent', cookies);
  deps.log('comment_new', { page, reply: parent !== null });
  await tellOwner(deps, { kind: page === GUESTBOOK ? 'guestbook' : 'comment', page });
  const comment = { ...forPage({ id, at, name, text, parent: parent ?? undefined }) };
  return done(form, 'waiting', { comment: { ...comment, state: 'waiting' } }, cookies);
}

/** @param {Action} action */
async function deleteComment({ request, deps, form, data }) {
  const page = pageKey(data.page);
  const id = commentId(data.id);
  if (!page || !id) return refuse(form, 'gone');
  const session = await deps.session.whoIs(request);
  if (!session) return refuse(form, 'signin');
  // Somebody else's and one that is not there get the same answer.
  if (!(await deps.store.removeComment(page, id, session.who.id)))
    return refuse(form, 'gone', session.cookies);
  deps.log('comment_deleted');
  return done(form, 'deleted', {}, session.cookies);
}

/** @param {Action} action */
async function react({ request, deps, form, data }) {
  const { store } = deps;
  const page = pageKey(data.page);
  const wanted = /** @type {Reaction} */ (data.reaction);
  if (!page) return refuse(form, 'page');
  if (!['like', 'dislike', 'none'].includes(wanted)) return refuse(form, 'reaction');

  const known = visitorOf(request);
  if (!known && wanted === 'none') return done(form, 'saved', await store.reactions(page, null));
  const day = dayOf(deps.now());
  if (
    !(await store.count(`react#${page}`, day, LIMITS.reactionsPerPage, 2)) ||
    !(await store.count('react', day, LIMITS.reactions, 2))
  ) {
    deps.log('limit', { what: 'reaction' });
    return refuse(form, 'limit');
  }
  // The cookie is only set here, after a press. It holds a random number and means nothing else.
  const visitor = known ?? randomBytes(16).toString('base64url');
  const cookies = known
    ? []
    : [`${VISITOR}=${visitor}; Path=/; Max-Age=${365 * DAY}; HttpOnly; SameSite=Lax; Secure`];
  const key = visitorKey(visitor, page);

  // Another tab may change it between the read and the write. Then the write does nothing,
  // and this looks again.
  for (let i = 0; i < TRIES; i += 1) {
    const { yours } = await store.reactions(page, key);
    if (yours === wanted || (await store.swapReaction(page, key, yours, wanted)))
      return done(form, 'saved', await store.reactions(page, key), cookies);
  }
  deps.log('reaction_busy');
  return refuse(form, 'limit', cookies);
}

/** @param {Action} action */
async function feedback({ deps, form, data }) {
  const text = cleanText(data.text, LENGTHS.feedback);
  const kind = data.kind === undefined ? 'feedback' : data.kind;
  const page = data.page === undefined || data.page === '' ? undefined : pageKey(data.page);
  if (kind !== 'feedback' && kind !== 'suggestion') return refuse(form, 'kind');
  if (page === null) return refuse(form, 'page');
  if (!text) return refuse(form, 'text');
  const now = deps.now();
  if (!(await deps.store.count('feedback', dayOf(now), LIMITS.feedback, 2)))
    return refuse(form, 'limit');
  await deps.store.addFeedback({ id: newId(now), at: now.toISOString(), kind, text, page });
  deps.log('feedback_new', { kind });
  await tellOwner(deps, { kind, page });
  return done(form, 'sent');
}

/** Sorts by time, and cannot be guessed. @param {Date} now */
const newId = (now) => `${now.toISOString()}~${randomBytes(8).toString('hex')}`;

/**
 * A message to the owner, and one email back to say it arrived.
 *
 * A stranger can type anybody's address, so that email is made useless for bothering people: it
 * is the same fixed words every time and repeats nothing that was typed (no name, no message),
 * one address gets it once in a calendar month, and there are LIMITS.receipts in a day. The
 * answer is the same whether it went out or not.
 * @param {Action} action
 */
async function contact({ deps, form, data }) {
  const { store, settings } = deps;
  const name = cleanName(data.name);
  const email = cleanAddress(data.email);
  const text = cleanText(data.text, LENGTHS.contact);
  if (!name) return refuse(form, 'name');
  if (!email) return refuse(form, 'email');
  if (!text) return refuse(form, 'text');
  const now = deps.now();
  const day = dayOf(now);
  if (!(await store.count('contact', day, LIMITS.contact, 2))) {
    deps.log('limit', { what: 'contact' });
    return refuse(form, 'limit');
  }
  const expiresAt = Math.floor(now.getTime() / 1000) + CONTACT_DAYS * DAY;
  await store.addContact({
    id: newId(now),
    at: now.toISOString(),
    name,
    email,
    text,
    expiresAt,
  });
  deps.log('contact_new');
  await tellOwner(deps, { kind: 'contact', from: { name, email, text } });
  try {
    const month = day.slice(0, 7);
    if (
      (await store.count(`receipt#${sha256(email.toLowerCase())}`, month, 1, 32)) &&
      (await store.count('receipt', day, LIMITS.receipts, 2))
    )
      await trySend(deps, 'receipt', { to: email, ...receiptEmail(settings) });
  } catch (error) {
    deps.log('mail_failed', { what: 'receipt', error: errorName(error) });
  }
  return done(form, 'sent');
}

/** The switch for emails about one's own comments. @param {Action} action */
async function setEmails({ request, deps, form, data }) {
  if (data.emails !== 'on' && data.emails !== 'off') return refuse(form, 'emails');
  const session = await deps.session.whoIs(request);
  if (!session) return refuse(form, 'signin');
  await deps.store.setMails(session.who.id, data.emails === 'off');
  return done(form, 'saved', { emails: data.emails === 'on' }, session.cookies);
}

/** The link in the emails: opening it shows a button, pressing it stops them. @param {Request} request @param {Deps} deps @returns {Promise<Answer>} */
async function emailsOff(request, deps) {
  const id = request.query.get('id') ?? '';
  const token = request.query.get('t') ?? '';
  const whole = /^[0-9a-f-]{36}$/.test(id) && /^[A-Za-z0-9_-]{32}$/.test(token);
  if (request.method !== 'GET' && request.method !== 'POST')
    return json(405, { ok: false, error: 'failed' });
  const broken = donePage('broken', deps.settings);
  if (!whole && broken) return htmlPage(broken, 400);
  // Mail scanners open links too, so opening it changes nothing.
  if (request.method === 'GET') return htmlPage(offPage());
  const stopped = await deps.store.stopMails(id, token);
  deps.log(stopped ? 'mails_off' : 'mails_off_unknown');
  // A mail program pressing the button itself (RFC 8058) must not be sent on anywhere.
  if (/(^|&)List-Unsubscribe=One-Click(&|$)/.test(request.body))
    return {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      cookies: [],
      body: 'These emails are off.',
    };
  return sendOn('off', []);
}

// ---- last active ---------------------------------------------------------------------------

/**
 * Write down that somebody was here today. The condition is in the write itself (aws.mjs), so
 * two requests at once still write one time a day. Never in the way of what the person came for.
 * @param {{ store: Pick<Store, 'active'>, now: () => Date, log: Deps['log'] }} deps
 * @param {string} person @param {Person | null} [known]  saves the write when it is already there
 */
export async function noteActive({ store, now, log }, person, known) {
  const day = dayOf(now());
  if (known?.lastActive === day) return;
  try {
    await store.active(person, day);
  } catch (error) {
    log('active_failed', { error: errorName(error) });
  }
}

// ---- what the owner's console may do -------------------------------------------------------

/**
 * Show a comment. The first time, its writer is thanked, and if it answers another comment, the
 * writer of that one is told. Pressing twice sends nothing twice.
 * @param {{ page: string, id: string }} which @param {DeskDeps} deps
 * @returns {Promise<{ changed: boolean, mails: number }>}
 */
export async function approve({ page, id }, deps) {
  const { store, settings } = deps;
  const now = deps.now();
  const comment = await store.setState(page, id, 'shown', now.toISOString());
  if (!comment) return { changed: false, mails: 0 };
  deps.log('comment_shown', { page });
  if (!comment.first) return { changed: true, mails: 0 };

  /** @param {string} what @param {string} person @param {typeof approvedEmail} email */
  const write = async (what, person, email) => {
    try {
      const to = await store.person(person);
      if (!to?.email || !to.mailToken || to.mailsOff) return 0;
      if (!(await store.count(`mail#${person}`, dayOf(now), LIMITS.mailsPerPerson, 2))) return 0;
      const site = settings.siteAddress;
      const link = `${pageAddress(site, page)}#${anchorOf(id)}`;
      const off = `${site}${BASE}/emails/off?id=${person}&t=${to.mailToken}`;
      return await trySend(deps, what, { to: to.email, ...email({ link, off }, settings) });
    } catch (error) {
      deps.log('mail_failed', { what, error: errorName(error) });
      return 0;
    }
  };
  let mails = await write('approved', comment.person, approvedEmail);
  if (comment.parent) {
    const parent = await store.comment(page, comment.parent);
    if (parent?.state === 'shown' && parent.person !== comment.person)
      mails += await write('reply', parent.person, replyEmail);
  }
  return { changed: true, mails };
}

/** @param {{ page: string, id: string }} which @param {DeskDeps} deps */
export async function hide({ page, id }, deps) {
  const comment = await deps.store.setState(page, id, 'hidden', deps.now().toISOString());
  if (comment) deps.log('comment_hidden', { page });
  return { changed: comment !== null, mails: 0 };
}

/**
 * One order from the console. Anything not understood is refused, and nothing is done.
 *   { action: 'approve' | 'hide', page, id }
 *   { action: 'finish', kind: 'feedback' | 'contact', id }
 *   { action: 'forget', person, email? }   everything one person wrote. Safe to run again
 * @param {Record<string, unknown>} order @param {DeskDeps} deps
 * @returns {Promise<Record<string, unknown> & { ok: boolean }>}
 */
export async function decide(order, deps) {
  const page = pageKey(order?.page);
  const id = commentId(order?.id);
  switch (order?.action) {
    case 'approve':
      if (page && id) return { ok: true, ...(await approve({ page, id }, deps)) };
      break;
    case 'hide':
      if (page && id) return { ok: true, ...(await hide({ page, id }, deps)) };
      break;
    case 'finish':
      if (id && (order.kind === 'feedback' || order.kind === 'contact'))
        return { ok: true, changed: await deps.store.finish(order.kind, id) };
      break;
    case 'forget': {
      const { person } = order;
      const email = order.email === undefined ? undefined : cleanAddress(order.email);
      if (typeof person === 'string' && /^[0-9a-f-]{36}$/.test(person) && email !== null) {
        const gone = await deps.store.forget(person, email);
        deps.log('person_forgotten', gone);
        return { ok: true, ...gone };
      }
    }
  }
  return { ok: false, error: 'order' };
}
