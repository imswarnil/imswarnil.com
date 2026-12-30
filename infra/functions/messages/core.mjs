/**
 * What the private worker does, with no AWS in it. One job at a time comes out of the queue:
 *
 *   join      somebody is on the list: start the welcome journey
 *   step      one email of a journey is due for one person (a timer put this in the queue)
 *   video     YouTube, or the feed, shows a video
 *   post      the blog says that a post was published
 *   announce  put everybody who gets the announcement in the queue, as many as today allows
 *   tell      the announcement for one person
 *   lease     YouTube's hub agreed to call us, for so many seconds
 *   daily     once a day: keep the hub calling, look at the feed
 *
 * The queue can hand out a job twice, so every job may run again without harm. An email is written
 * down BEFORE it is sent, under an ID made from what it is and who it is for. If the function dies
 * between the two, that email is never sent: one missing email is better than the same one twice.
 *
 * Nobody has to tell the journeys that a person left. The person is read just before each email,
 * and when they are gone, or a bounce or a spam report stopped them, the journey ends there.
 */
import { createHash } from 'node:crypto';
import { errorName, ROUTES } from '../newsletter/core.mjs';
import { DEFAULT_JOURNEYS, NEW_POST, NEW_VIDEO, WELCOME } from './defaults.mjs';
import { destination, listEmail } from './email.mjs';
import { isPost, postAddress } from './ghost.mjs';
import { callbackPath, hubSecret, linkPath } from './links.mjs';
import { isChannel, isVideo, oneLine, watchAddress } from './youtube.mjs';

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Ask the hub again when less than this is left. The daily run gets three chances. */
const RENEW_BEFORE = 3 * DAY;
/** A video or a post older than this is never announced, whatever brought it here. */
const FRESH = 3 * DAY;
/** Mail filters open every link within seconds of delivery. A click this early is not a person's. */
const SCANNERS_ARE_DONE = 20_000;

/**
 * @typedef {import('./defaults.mjs').Step} Step
 * @typedef {import('./defaults.mjs').Journey} Journey
 * @typedef {import('./youtube.mjs').Video} Video
 *
 * What can be announced. A job names it by its kind: { video: id } or { post: id }.
 * @typedef {'video' | 'post'} NewsKind
 * @typedef {{ kind: NewsKind, id: string, title: string, published: string, channel?: string, url?: string, excerpt?: string }} News
 *   url and excerpt: a post's. A video's address is made from its ID
 *
 * @typedef {'sending' | 'waiting' | 'sent' | 'refused' | 'unsure'} MessageState
 *
 * @typedef {object} Settings
 * @property {number} dailyCap
 * @property {number} perSecond
 * @property {string} channelId
 * @property {string} announceFrom  videos from this time on. Empty: off
 * @property {string} announcePostsFrom  the same for posts
 *
 * @typedef {object} Store
 * @property {() => Promise<Settings>} settings
 * @property {(id: string) => Promise<{ email: string, token: string, createdAt: string } | null>} person
 * @property {(after?: string) => AsyncIterable<string>} people  the keys of the people, and only those
 * @property {(id: string) => Promise<boolean>} stopped
 * @property {(id: string) => Promise<Journey | null>} journey  steps in order
 * @property {(journeys: Journey[]) => Promise<void>} seed  writes what is not there yet
 * @property {(person: string, journey: string, fields: { joined: string, state: string, step: number, nextAt?: string }) => Promise<void>} progress
 * @property {(message: { id: string, kind: string, about: string, person?: string, day: string, at: string }) => Promise<boolean>} claim
 *   true when this message is ours to send; false when it was sent, or is being sent
 * @property {(id: string, state: MessageState, mailId?: string) => Promise<void>} mark
 * @property {(link: { id: string, n: number, url: string, countFrom: string }) => Promise<void>} addLink
 * @property {(day: string) => Promise<number>} sentToday
 * @property {(day: string, cap: number) => Promise<boolean>} count
 * @property {(news: News & { state: string, seenAt: string }) => Promise<boolean>} addNews  false when it is there already
 * @property {(kind: NewsKind, id: string) => Promise<(News & { state: string }) | null>} news
 * @property {(kind: NewsKind, id: string, state: string) => Promise<void>} markNews
 * @property {() => Promise<{ channel: string, until: string } | null>} lease
 * @property {(lease: { channel: string, until: string }) => Promise<void>} saveLease
 *
 * @typedef {object} Deps
 * @property {Store} store
 * @property {(jobs: Record<string, unknown>[]) => Promise<void>} enqueue
 * @property {(timer: { name: string, at: Date, job: Record<string, unknown> }) => Promise<void>} setTimer  the same name twice is one timer
 * @property {(message: { to: string, id: string, kind: string, subject: string, text: string, html: string, headers: Record<string, string> }) => Promise<string>} sendMail
 * @property {((message: { title: string, body: string, path: string }) => Promise<void>) | null} notify  null: notifications are off
 * @property {{ subscribe: (input: { channel: string, callback: string, secret: string }) => Promise<void>, feed: (channel: string) => Promise<Video[]> }} youtube
 * @property {{ address: string, read: (url: string) => Promise<import('./ghost.mjs').Page> }} blog
 * @property {string} key
 * @property {{ authorName: string, siteName: string, contactAddress: string, siteAddress: string }} site
 * @property {number} workers  how many of these run side by side
 * @property {() => Date} now
 * @property {(ms: number) => Promise<void>} wait
 * @property {(event: string, fields?: Record<string, unknown>) => void} log  never given an address, a name or a token
 */

// ---- small parts ---------------------------------------------------------------------------

/** @param {Date} date */
const dayOf = (date) => date.toISOString().slice(0, 10);
/** The console makes message IDs in the same way: neither changes alone. @param {string[]} parts */
const digest = (...parts) =>
  createHash('sha256').update(parts.join('\n'), 'utf8').digest('hex').slice(0, 32);
/**
 * 07:00 UTC on the next day: 8 in the morning in Budapest, 9 in summer. The day's count starts again
 * at midnight UTC, long before, so the emails that had to wait find room.
 * @param {Date} now
 */
const nextMorning = (now) => new Date(Date.parse(`${dayOf(now)}T07:00:00Z`) + DAY);
/** @param {unknown} value @returns {value is string} */
const isPerson = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/**
 * What is different between a video and a post. Everything else about an announcement is one code.
 * @type {Record<NewsKind, { isId: (value: unknown) => value is string, journey: string, from: 'announceFrom' | 'announcePostsFrom', notice: string }>}
 */
const KINDS = {
  video: {
    isId: isVideo,
    journey: NEW_VIDEO,
    from: 'announceFrom',
    notice: 'A new video is out',
  },
  post: {
    isId: isPost,
    journey: NEW_POST,
    from: 'announcePostsFrom',
    notice: 'A new post is on the blog',
  },
};
/** @param {News} news */
const addressOf = ({ kind, id, url }) => (kind === 'video' ? watchAddress(id) : (url ?? ''));

/** What a job is about, as it is in the table. @param {Record<string, unknown>} job @param {Store} store */
async function newsIn(job, store) {
  const kind = job.post === undefined ? 'video' : 'post';
  const id = job[kind];
  return KINDS[kind].isId(id) ? store.news(kind, id) : null;
}

/**
 * What a failed send means. Only a clear "no" is safe to try again: after a broken connection
 * nobody knows whether the email went out.
 * @param {unknown} error @returns {'refused' | 'retry' | 'unsure'}
 */
export function verdict(error) {
  const name = errorName(error);
  // This one email will never be taken (in the sandbox: an address SES does not know).
  if (name === 'MessageRejected' || name === 'BadRequestException') return 'refused';
  const status = /** @type {any} */ (error)?.$metadata?.httpStatusCode;
  return status >= 400 && status < 500 ? 'retry' : 'unsure';
}

// ---- one email -----------------------------------------------------------------------------

/**
 * @param {{ id: string, kind: string, about: string, personId: string, person: { email: string, token: string }, step: Step, news?: News }} input
 * @param {Deps} deps
 * @returns {Promise<'sent' | 'already' | 'later' | 'refused' | 'unsure'>}
 */
async function deliver({ id, kind, about, personId, person, step, news }, deps) {
  const { store, site, key, log } = deps;
  const { dailyCap, perSecond } = await store.settings();
  const now = deps.now();
  const day = dayOf(now);
  const mine = await store.claim({ id, kind, about, person: personId, day, at: now.toISOString() });
  if (!mine) return 'already';

  /** @type {Parameters<Deps['sendMail']>[0]} */
  let message;
  try {
    if (!(await store.count(day, dailyCap))) {
      await store.mark(id, 'waiting');
      log('mail_later', { kind, why: 'daily cap' });
      return 'later';
    }
    const url = step.buttonText
      ? destination(step.buttonUrl, site.siteAddress, news && addressOf(news))
      : null;
    if (url) {
      const countFrom = new Date(now.getTime() + SCANNERS_ARE_DONE).toISOString();
      await store.addLink({ id, n: 1, url, countFrom });
    }
    message = {
      to: person.email,
      id,
      kind,
      ...listEmail(
        {
          step,
          about: news && { ...news, url: addressOf(news) },
          link: url && `${site.siteAddress}${linkPath(key, id, 1)}`,
          leave: `${site.siteAddress}${ROUTES.unsubscribe}/?id=${personId}&t=${person.token}`,
        },
        site,
      ),
    };
  } catch (error) {
    // Nothing was sent yet, so the next try may have it.
    await store.mark(id, 'waiting');
    throw error;
  }

  /** @type {string} */
  let mailId;
  try {
    mailId = await sendPatiently(message, deps);
  } catch (error) {
    const meaning = verdict(error);
    log('mail_failed', { kind, meaning, error: errorName(error) });
    await store.mark(id, meaning === 'retry' ? 'waiting' : meaning);
    if (meaning === 'retry') throw error;
    return meaning;
  } finally {
    // SES takes so many a second, over all the workers together.
    await deps.wait((1000 * deps.workers) / perSecond);
  }
  // It is out. If this last note fails, the message stays "sending", which also stops a second one.
  try {
    await store.mark(id, 'sent', mailId);
  } catch (error) {
    log('note_lost', { error: errorName(error) });
  }
  log('mail_sent', { kind });
  return 'sent';
}

/** Something else on the site may be sending in the same second. @param {Parameters<Deps['sendMail']>[0]} message @param {Deps} deps */
async function sendPatiently(message, deps) {
  for (let tries = 1; ; tries += 1) {
    try {
      return await deps.sendMail(message);
    } catch (error) {
      if (errorName(error) !== 'TooManyRequestsException' || tries === 3) throw error;
      await deps.wait(1500 * tries);
    }
  }
}

// ---- journeys ------------------------------------------------------------------------------

/** @param {string} id @param {Deps} deps */
async function journeyOf(id, { store }) {
  const found = await store.journey(id);
  if (found) return found;
  await store.seed(DEFAULT_JOURNEYS);
  return store.journey(id);
}

/** @param {{ person?: unknown }} job @param {Deps} deps */
async function join({ person: id }, deps) {
  if (!isPerson(id)) return deps.log('job_dropped', { why: 'not whole' });
  const person = await deps.store.person(id);
  const journey = await journeyOf(WELCOME, deps);
  if (!person || !journey?.on || journey.steps.length === 0) return;
  deps.log('journey_started', { journey: WELCOME });
  await goOn({ journey, personId: id, joined: person.createdAt, after: 0 }, deps);
}

/**
 * The next email of a journey: now when it is due, by timer when it is not.
 * @param {{ journey: Journey, personId: string, joined: string, after: number }} place @param {Deps} deps
 */
async function goOn({ journey, personId, joined, after }, deps) {
  const { store } = deps;
  const next = journey.steps.find((step) => step.n > after);
  if (!next) {
    await store.progress(personId, journey.id, { joined, state: 'done', step: after });
    return;
  }
  const job = { kind: 'step', journey: journey.id, person: personId, joined, step: next.n };
  const due = Date.parse(joined) + next.afterDays * DAY;
  if (after === 0 && next.afterDays === 0) {
    await store.progress(personId, journey.id, { joined, state: 'active', step: next.n });
    await step(job, deps);
    return;
  }
  const at = new Date(Math.max(due, deps.now().getTime() + MINUTE));
  await deps.setTimer({
    name: `step-${digest(journey.id, personId, joined, String(next.n))}`,
    at,
    job,
  });
  await store.progress(personId, journey.id, {
    joined,
    state: 'active',
    step: next.n,
    nextAt: at.toISOString(),
  });
}

/** @param {{ journey?: unknown, person?: unknown, joined?: unknown, step?: unknown }} job @param {Deps} deps */
async function step(job, deps) {
  const { store, log } = deps;
  const { journey: journeyId, person: personId, joined, step: n } = job;
  if (
    !isPerson(personId) ||
    typeof journeyId !== 'string' ||
    typeof joined !== 'string' ||
    typeof n !== 'number'
  )
    return log('job_dropped', { why: 'not whole' });

  const person = await store.person(personId);
  // They left and came back: a new journey runs, and this timer belongs to the old one.
  if (person && person.createdAt !== joined) return;
  const journey = await store.journey(journeyId);
  const over = !person
    ? 'left'
    : (await store.stopped(personId))
      ? 'stopped'
      : !journey?.on
        ? 'off'
        : null;
  if (over || !person || !journey) {
    log('journey_ended', { journey: journeyId, why: over });
    await store.progress(personId, journeyId, { joined, state: over ?? 'off', step: n });
    return;
  }

  // The owner may have taken this step out since the timer was set. Then the next one counts.
  const current = journey.steps.find((one) => one.n === n);
  if (current) {
    const id = digest('step', journeyId, personId, joined, String(n));
    const about = `${journeyId}#${n}`;
    const result = await deliver(
      { id, kind: 'journey', about, personId, person, step: current },
      deps,
    );
    if (result === 'later') {
      const now = deps.now();
      const name = `later-${digest(id, dayOf(now))}`;
      return deps.setTimer({ name, at: nextMorning(now), job: { ...job, kind: 'step' } });
    }
  }
  await goOn({ journey, personId, joined, after: n }, deps);
}

// ---- new videos and posts ------------------------------------------------------------------

/** @param {Record<string, unknown>} job @returns {Video | null} */
function videoIn({ channel, id, title, published }) {
  if (!isChannel(channel) || !isVideo(id)) return null;
  if (typeof title !== 'string' || typeof published !== 'string') return null;
  if (Number.isNaN(Date.parse(published))) return null;
  return { channel, id, title: oneLine(title, 100), published };
}

/**
 * Written down once, for good, and announced if it should be. What is first seen while nobody is to
 * be told stays "seen", so a later change (the switch, the tag, publishing it again) sends nothing.
 * @param {News} news @param {boolean} announce @param {Deps} deps
 */
async function found(news, announce, deps) {
  const { store, log } = deps;
  const { kind, id } = news;
  const isNew = await store.addNews({
    ...news,
    state: announce ? 'new' : 'seen',
    seenAt: deps.now().toISOString(),
  });
  // A changed title or description is sent as well. "new" means that an earlier try stopped here.
  if (!isNew && (await store.news(kind, id))?.state !== 'new') return;
  if (isNew) log(`${kind}_found`, { announce });
  if (isNew && !announce) return;
  await deps.enqueue([{ kind: 'announce', [kind]: id }]);
  await store.markNews(kind, id, 'announcing');
}

/** Only what came out after the owner turned announcing on, and not long ago. @param {string} published @param {string} from @param {Deps} deps */
const isTime = (published, from, deps) =>
  from !== '' &&
  Date.parse(published) >= Date.parse(from) &&
  deps.now().getTime() - Date.parse(published) < FRESH;

/** @param {Record<string, unknown>} job @param {Deps} deps */
async function video(job, deps) {
  const one = videoIn(job);
  if (!one) return deps.log('job_dropped', { why: 'not whole' });
  const { channelId, announceFrom } = await deps.store.settings();
  if (one.channel !== channelId) return;
  await found({ kind: 'video', ...one }, isTime(one.published, announceFrom, deps), deps);
}

/** @param {{ id?: unknown, url?: unknown, quiet?: unknown }} job @param {Deps} deps */
async function post({ id, url: raw, quiet }, deps) {
  const { store, blog } = deps;
  const url = postAddress(raw, blog.address);
  if (!isPost(id) || !url || typeof quiet !== 'string')
    return deps.log('job_dropped', { why: 'not whole' });
  const known = await store.news('post', id);
  if (known && known.state !== 'new') return;
  const { announcePostsFrom } = await store.settings();
  if (!known && (quiet !== '' || announcePostsFrom === ''))
    return found({ kind: 'post', id, title: '', published: '', url }, false, deps);

  // It throws when the public cannot read the post yet, and the queue comes back to it.
  const { open, ...page } = await blog.read(url);
  const announce = open && isTime(page.published, announcePostsFrom, deps);
  await found({ kind: 'post', id, url, ...page }, announce, deps);
}

/** @param {Record<string, unknown>} job @param {Deps} deps */
async function announce(job, deps) {
  const { store, log } = deps;
  const settings = await store.settings();
  const news = await newsIn(job, store);
  // The switch also stops an announcement that is on its way.
  if (!news || settings[KINDS[news.kind].from] === '') return log('announce_stopped');
  const { kind, id } = news;
  const { after } = job;

  if (typeof after !== 'string') await notifyBrowsers(news, deps);

  const now = deps.now();
  const day = dayOf(now);
  const room = Math.max(0, settings.dailyCap - (await store.sentToday(day)));
  let last = typeof after === 'string' ? after : undefined;
  let count = 0;
  /** @type {Record<string, unknown>[]} */
  let batch = [];
  for await (const person of store.people(last)) {
    if (count === room) {
      await deps.enqueue(batch);
      const name = `announce-${digest(id, day)}`;
      await deps.setTimer({
        name,
        at: nextMorning(now),
        job: { kind: 'announce', [kind]: id, after: last ?? '' },
      });
      return log('announce_goes_on_tomorrow', { people: count });
    }
    batch.push({ kind: 'tell', [kind]: id, person });
    count += 1;
    last = person;
    if (batch.length === 10) {
      await deps.enqueue(batch);
      batch = [];
    }
  }
  await deps.enqueue(batch);
  await store.markNews(kind, id, 'announced');
  log('announced', { kind, people: count });
}

/** One notification to every browser that said yes. It never holds up the emails. @param {News} news @param {Deps} deps */
async function notifyBrowsers(news, deps) {
  const { store, log } = deps;
  if (!deps.notify) return;
  const now = deps.now();
  const at = now.toISOString();
  const id = digest('push', news.id);
  const about = `${news.kind}#${news.id}`;
  if (!(await store.claim({ id, kind: 'push', about, day: dayOf(now), at }))) return;
  try {
    // Nobody scans a notification, so its clicks count from the start.
    await store.addLink({ id, n: 1, url: addressOf(news), countFrom: at });
    await deps.notify({
      title: KINDS[news.kind].notice,
      body: news.title,
      path: linkPath(deps.key, id, 1),
    });
    await store.mark(id, 'sent');
  } catch (error) {
    await store.mark(id, 'unsure');
    log('notify_failed', { error: errorName(error) });
  }
}

/** @param {Record<string, unknown>} job @param {Deps} deps */
async function tell(job, deps) {
  const { store, log } = deps;
  const { person: personId } = job;
  if (!isPerson(personId)) return log('job_dropped', { why: 'not whole' });
  const news = await newsIn(job, store);
  if (!news) return log('job_dropped', { why: 'not known' });
  const { kind } = news;
  const settings = await store.settings();
  const person = await store.person(personId);
  if (!person || settings[KINDS[kind].from] === '' || (await store.stopped(personId))) return;
  const journey = await journeyOf(KINDS[kind].journey, deps);
  const first = journey?.steps[0];
  if (!journey?.on || !first) return;

  // The console makes the same ID to find what one person got: see digest().
  const id = digest(kind, news.id, personId);
  const about = `${kind}#${news.id}`;
  const result = await deliver({ id, kind, about, personId, person, step: first, news }, deps);
  if (result !== 'later') return;
  const now = deps.now();
  await deps.setTimer({
    name: `later-${digest(id, dayOf(now))}`,
    at: nextMorning(now),
    job: { kind: 'tell', [kind]: news.id, person: personId },
  });
}

/** @param {{ channel?: unknown, seconds?: unknown }} job @param {Deps} deps */
async function lease({ channel, seconds }, deps) {
  if (!isChannel(channel) || typeof seconds !== 'number' || !(seconds > 0)) return;
  if (channel !== (await deps.store.settings()).channelId) return;
  const until = new Date(deps.now().getTime() + Math.min(seconds * 1000, 30 * DAY));
  await deps.store.saveLease({ channel, until: until.toISOString() });
  deps.log('hub_agreed');
}

/** @param {Deps} deps */
async function daily(deps) {
  const { store, youtube, key, site, log } = deps;
  await store.seed(DEFAULT_JOURNEYS);
  const { channelId } = await store.settings();
  if (channelId === '') return log('daily', { channel: false });

  // Two things that can fail on their own: neither stops the other, and tomorrow is another day.
  try {
    const held = await store.lease();
    const left = held?.channel === channelId ? Date.parse(held.until) - deps.now().getTime() : 0;
    if (left < RENEW_BEFORE) {
      await youtube.subscribe({
        channel: channelId,
        callback: `${site.siteAddress}${callbackPath(key, channelId)}`,
        secret: hubSecret(key, channelId),
      });
      log('hub_asked');
    }
  } catch (error) {
    log('hub_failed', { error: errorName(error) });
  }
  /** @type {Video[]} */
  let videos = [];
  try {
    videos = await youtube.feed(channelId);
  } catch (error) {
    log('feed_failed', { error: errorName(error) });
  }
  for (const one of videos) await video(one, deps);
  log('daily', { channel: true, videos: videos.length });
}

// ---- the way in ----------------------------------------------------------------------------

/** @param {unknown} job @param {Deps} deps @returns {Promise<void>} */
export async function work(job, deps) {
  const { kind, ...rest } = /** @type {Record<string, unknown>} */ (job ?? {});
  switch (kind) {
    case 'join':
      return join(rest, deps);
    case 'step':
      return step(rest, deps);
    case 'video':
      return video(rest, deps);
    case 'post':
      return post(rest, deps);
    case 'announce':
      return announce(rest, deps);
    case 'tell':
      return tell(rest, deps);
    case 'lease':
      return lease(rest, deps);
    case 'daily':
      return daily(deps);
    default:
      return deps.log('job_dropped', { why: 'unknown kind' });
  }
}
