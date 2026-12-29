/**
 * The community API on this computer, for "npm run dev" only. It runs the real rules
 * (infra/functions/community/core.mjs) with everything in memory: nothing leaves the computer, and
 * all of it is gone when the server stops. It starts empty. Nothing here is ever part of a build.
 *
 * Two things only this one has:
 *   /api/dev/approve/   shows every comment that waits, as the owner's console will
 *   DEV_COMMUNITY=off   answers nothing, to see the pages the way they are with no API
 */
import { BASE, decide, handle } from '../../../infra/functions/community/core.mjs';

const comments = [];
const reactions = new Map();
const people = new Map();
const counts = new Map();
const PER_PAGE = 20;

const forPage = ({ id, at, name, text, parent }) => ({ id, at, name, text, parent });
const personOf = (id) => {
  if (!people.has(id)) people.set(id, { mailsOff: false });
  return people.get(id);
};
const find = (page, id) => comments.find((c) => c.page === page && c.id === id);

const store = {
  count: async (what, period, cap) => {
    const key = `${what}#${period}`;
    const now = counts.get(key) ?? 0;
    if (now >= cap) return false;
    counts.set(key, now + 1);
    return true;
  },
  shown: async (page, { after, newest }) => {
    const found = comments
      .filter((c) => c.page === page && c.state === 'shown')
      .sort((a, b) => (newest ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id)))
      .filter((c) => !after || (newest ? c.id < after : c.id > after));
    const some = found.slice(0, PER_PAGE);
    return {
      comments: some.map(forPage),
      ...(found.length > PER_PAGE && { next: some.at(-1).id }),
    };
  },
  own: async (person, page) =>
    comments
      .filter((c) => c.page === page && c.person === person)
      .map((c) => ({ ...forPage(c), state: c.state })),
  person: async (id) => people.get(id) ?? null,
  addComment: async ({ mailToken, ...item }) => {
    if (item.parent) {
      const parent = find(item.page, item.parent);
      if (!parent || parent.state !== 'shown' || parent.parent) return false;
    }
    comments.push({ ...item, state: 'waiting' });
    const person = personOf(item.person);
    Object.assign(person, { name: item.name, email: item.email });
    person.mailToken ??= mailToken;
    return true;
  },
  removeComment: async (page, id, person) => {
    const at = comments.findIndex((c) => c.page === page && c.id === id && c.person === person);
    if (at !== -1) comments.splice(at, 1);
    return at !== -1;
  },
  comment: async (page, id) => find(page, id) ?? null,
  setState: async (page, id, to) => {
    const comment = find(page, id);
    if (!comment || comment.state === to) return null;
    const first = to === 'shown' && !comment.wasShown;
    Object.assign(comment, { state: to, wasShown: comment.wasShown || to === 'shown' });
    return { first, person: comment.person, parent: comment.parent };
  },
  reactions: async (page, visitor) => {
    const all = [...(reactions.get(page) ?? new Map())];
    const total = (kind) => all.filter(([, one]) => one === kind).length;
    return {
      like: total('like'),
      dislike: total('dislike'),
      yours: all.find(([key]) => key === visitor)?.[1] ?? 'none',
    };
  },
  swapReaction: async (page, visitor, from, to) => {
    if (!reactions.has(page)) reactions.set(page, new Map());
    const all = reactions.get(page);
    if ((all.get(visitor) ?? 'none') !== from) return false;
    if (to === 'none') all.delete(visitor);
    else all.set(visitor, to);
    return true;
  },
  addFeedback: async () => {},
  addContact: async () => {},
  setMails: async (id, off) => {
    personOf(id).mailsOff = off;
  },
  stopMails: async (id, token) => {
    const person = people.get(id);
    if (!person || person.mailToken !== token) return false;
    person.mailsOff = true;
    return true;
  },
  active: async (id, day) => {
    personOf(id).lastActive = day;
    return true;
  },
};

/** @param {{ whoIs: (request: any) => Promise<any>, send: (message: any) => Promise<void> }} tools */
export async function devCommunity(asked, { whoIs, send, origin, log }) {
  if (process.env.DEV_COMMUNITY === 'off')
    return { status: 404, headers: { 'content-type': 'text/html' }, cookies: [], body: '' };
  const deps = {
    store,
    mail: { send },
    session: { whoIs },
    settings: {
      siteName: 'imswarnil.com',
      siteAddress: origin,
      contactAddress: 'contact@imswarnil.com',
      authorName: 'Swarnil Singhai',
      consoleAddress: origin,
    },
    now: () => new Date(),
    log,
  };
  if (asked.path.startsWith('/api/dev/approve')) {
    const waiting = comments.filter((c) => c.state === 'waiting');
    for (const { page, id } of waiting) await decide({ action: 'approve', page, id }, deps);
    return {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
      cookies: [],
      body: `${waiting.length} shown.`,
    };
  }
  return handle(asked, deps);
}

export const isCommunity = (path) =>
  path.startsWith(`${BASE}/`) || path.startsWith('/api/dev/approve');
