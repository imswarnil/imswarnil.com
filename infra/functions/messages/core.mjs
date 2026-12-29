/**
 * What the private worker does, with no AWS in it. One job at a time comes out of the queue:
 *
 *   join      somebody is on the list: start the welcome journey
 *   step      one email of a journey is due for one person (a timer put this in the queue)
 *   video     YouTube, or the feed, shows a video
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
import { DEFAULT_JOURNEYS, NEW_VIDEO, WELCOME } from './defaults.mjs';
import { destination, journeyEmail } from './email.mjs';
import { callbackPath, hubSecret, linkPath } from './links.mjs';
import { isChannel, isVideo, oneLine, watchAddress } from './youtube.mjs';

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Ask the hub again when less than this is left. The daily run gets three chances. */
const RENEW_BEFORE = 3 * DAY;
/** A video older than this is never announced, whatever brought it here. */
const FRESH = 3 * DAY;
/** Mail filters open every link within seconds of delivery. A click this early is not a person's. */
const SCANNERS_ARE_DONE = 20_000;

/**
 * @typedef {import('./defaults.mjs').Step} Step
 * @typedef {import('./defaults.mjs').Journey} Journey
 * @typedef {import('./youtube.mjs').Video} Video
 * @typedef {'sending' | 'waiting' | 'sent' | 'refused' | 'unsure'} MessageState
 *
 * @typedef {object} Settings
 * @property {number} dailyCap
 * @property {number} perSecond
 * @property {string} channelId
 * @property {string} announceFrom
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
 * @property {(video: Video & { state: string, seenAt: string }) => Promise<boolean>} addVideo
 * @property {(id: string) => Promise<(Video & { state: string }) | null>} video
 * @property {(id: string, state: string) => Promise<void>} markVideo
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
/** @param {string[]} parts */
const digest = (...parts) =>
  createHash('sha256').update(parts.join('\n'), 'utf8').digest('hex').slice(0, 32);
/** 09:30 in India on the next day: the day's count starts again at midnight UTC. @param {Date} now */
const nextMorning = (now) => new Date(Date.parse(`${dayOf(now)}T04:00:00Z`) + DAY);
/** @param {unknown} value @returns {value is string} */
const isPerson = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** @param {string} text @param {Video} video */
const fill = (text, video) => text.replaceAll('{title}', () => video.title);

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
 * @param {{ id: string, kind: string, about: string, personId: string, person: { email: string, token: string }, step: Step, video?: Video }} input
 * @param {Deps} deps
 * @returns {Promise<'sent' | 'already' | 'later' | 'refused' | 'unsure'>}
 */
async function deliver({ id, kind, about, personId, person, step, video }, deps) {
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
      ? destination(step.buttonUrl, site.siteAddress, video && watchAddress(video.id))
      : null;
    if (url) {
      const countFrom = new Date(now.getTime() + SCANNERS_ARE_DONE).toISOString();
      await store.addLink({ id, n: 1, url, countFrom });
    }
    const words = (/** @type {string} */ text) => (video ? fill(text, video) : text);
    message = {
      to: person.email,
      id,
      kind,
      ...journeyEmail({
        subject: oneLine(words(step.subject), 150),
        opening: words(step.opening),
        lines: step.lines.map(words),
        button: url
          ? { text: step.buttonText, url: `${site.siteAddress}${linkPath(key, id, 1)}` }
          : null,
        leave: `${site.siteAddress}${ROUTES.unsubscribe}/?id=${personId}&t=${person.token}`,
        site: site.siteAddress,
        settings: site,
      }),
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

// ---- videos --------------------------------------------------------------------------------

/** @param {Record<string, unknown>} job @returns {Video | null} */
function videoIn({ channel, id, title, published }) {
  if (!isChannel(channel) || !isVideo(id)) return null;
  if (typeof title !== 'string' || typeof published !== 'string') return null;
  if (Number.isNaN(Date.parse(published))) return null;
  return { channel, id, title: oneLine(title, 100), published };
}

/** @param {Record<string, unknown>} job @param {Deps} deps */
async function video(job, deps) {
  const { store, log } = deps;
  const found = videoIn(job);
  if (!found) return log('job_dropped', { why: 'not whole' });
  const { channelId, announceFrom } = await store.settings();
  if (found.channel !== channelId) return;

  const now = deps.now().getTime();
  const published = Date.parse(found.published);
  // Only what came out after the owner turned announcing on. A video that is first seen while it
  // is off is written down as seen, so turning it on later does not bring it back.
  const announce =
    announceFrom !== '' && published >= Date.parse(announceFrom) && now - published < FRESH;
  const isNew = await store.addVideo({
    ...found,
    state: announce ? 'new' : 'seen',
    seenAt: new Date(now).toISOString(),
  });
  // A changed title or description is sent as well. "new" means that an earlier try stopped here.
  if (!isNew && (await store.video(found.id))?.state !== 'new') return;
  if (isNew) log('video_found', { announce });
  if (isNew && !announce) return;
  await deps.enqueue([{ kind: 'announce', video: found.id }]);
  await store.markVideo(found.id, 'announcing');
}

/** @param {{ video?: unknown, after?: unknown }} job @param {Deps} deps */
async function announce({ video: videoId, after }, deps) {
  const { store, log } = deps;
  const settings = await store.settings();
  const found = isVideo(videoId) ? await store.video(videoId) : null;
  // The switch also stops an announcement that is on its way.
  if (!found || settings.announceFrom === '') return log('announce_stopped');

  if (typeof after !== 'string') await notifyBrowsers(found, deps);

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
      const name = `announce-${digest(found.id, day)}`;
      const job = { kind: 'announce', video: found.id, after: last ?? '' };
      await deps.setTimer({ name, at: nextMorning(now), job });
      return log('announce_goes_on_tomorrow', { people: count });
    }
    batch.push({ kind: 'tell', video: found.id, person });
    count += 1;
    last = person;
    if (batch.length === 10) {
      await deps.enqueue(batch);
      batch = [];
    }
  }
  await deps.enqueue(batch);
  await store.markVideo(found.id, 'announced');
  log('announced', { people: count });
}

/** One notification to every browser that said yes. It never holds up the emails. @param {Video} found @param {Deps} deps */
async function notifyBrowsers(found, deps) {
  const { store, log } = deps;
  if (!deps.notify) return;
  const now = deps.now();
  const at = now.toISOString();
  const id = digest('push', found.id);
  if (!(await store.claim({ id, kind: 'push', about: `video#${found.id}`, day: dayOf(now), at })))
    return;
  try {
    // Nobody scans a notification, so its clicks count from the start.
    await store.addLink({ id, n: 1, url: watchAddress(found.id), countFrom: at });
    await deps.notify({
      title: 'A new video is out',
      body: found.title,
      path: linkPath(deps.key, id, 1),
    });
    await store.mark(id, 'sent');
  } catch (error) {
    await store.mark(id, 'unsure');
    log('notify_failed', { error: errorName(error) });
  }
}

/** @param {{ video?: unknown, person?: unknown }} job @param {Deps} deps */
async function tell({ video: videoId, person: personId }, deps) {
  const { store, log } = deps;
  if (!isPerson(personId) || !isVideo(videoId)) return log('job_dropped', { why: 'not whole' });
  const { announceFrom } = await store.settings();
  const found = await store.video(videoId);
  const person = await store.person(personId);
  if (!found || !person || announceFrom === '' || (await store.stopped(personId))) return;
  const journey = await journeyOf(NEW_VIDEO, deps);
  const first = journey?.steps[0];
  if (!journey?.on || !first) return;

  const id = digest('video', found.id, personId);
  const about = `video#${found.id}`;
  const result = await deliver(
    { id, kind: 'video', about, personId, person, step: first, video: found },
    deps,
  );
  if (result !== 'later') return;
  const now = deps.now();
  const job = { kind: 'tell', video: found.id, person: personId };
  await deps.setTimer({ name: `later-${digest(id, dayOf(now))}`, at: nextMorning(now), job });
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
  for (const found of videos) await video(found, deps);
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
