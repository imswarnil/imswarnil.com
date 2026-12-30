import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { App, Duration, Stack, Validations } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { AwsSolutionsChecks } from 'cdk-nag';
import { handler as publicHandler } from '../functions/messages/api.mjs';
import {
  makeEventStore,
  makeMail,
  makePublicStore,
  makeQueue,
  makeSecret,
  makeStore,
  makeTimers,
  readOrMakeKey,
} from '../functions/messages/aws.mjs';
import { verdict, work, type Deps } from '../functions/messages/core.mjs';
import { DEFAULT_JOURNEYS } from '../functions/messages/defaults.mjs';
import { destination } from '../functions/messages/email.mjs';
import { record } from '../functions/messages/events.mjs';
import { GHOST, makeBlog, postAddress, readPage } from '../functions/messages/ghost.mjs';
import {
  callbackPath,
  hubSecret,
  linkPath,
  readCallbackPath,
  readLinkPath,
} from '../functions/messages/links.mjs';
import { answer, isRobot, type Deps as PublicDeps } from '../functions/messages/public.mjs';
import { makeStart } from '../functions/messages/start.mjs';
import { handler as workerHandler } from '../functions/messages/worker.mjs';
import { makeYoutube, oneLine, readFeed, topicOf } from '../functions/messages/youtube.mjs';
import { subscriberId } from '../functions/newsletter/core.mjs';
import { checkMessage } from '../functions/newsletter/push.mjs';
import { config } from '../lib/config';
import { Messages } from '../lib/constructs/messages';
import { SmallFunction } from '../lib/constructs/small-function';
import { identity, onlyResource, resourcesOfType, statements } from './helpers';

const SITE = 'https://site.example';
const BLOG = 'https://blog.example';
const POST = '6b321f16cbe4b50001337740';
const POST_URL = `${BLOG}/blog/a-post/`;
const KEY = 'a-key-for-the-tests';
const CHANNEL = `UC${'a'.repeat(22)}`;
const VIDEO = 'abcdefghijk';
const DAY = 86_400_000;
const AT = '2026-12-29T10:00:00.000Z';
const PERSON = subscriberId('person@example.com');
const named = (name: string, status?: number) =>
  Object.assign(new Error('no: person@example.com'), {
    name,
    ...(status ? { $metadata: { httpStatusCode: status } } : {}),
  });

/** The worker's rules, with everything it touches in memory. */
function world(settings: Partial<Awaited<ReturnType<Deps['store']['settings']>>> = {}) {
  let now = Date.parse('2026-12-29T10:00:00Z');
  const people = new Map<string, { email: string; token: string; createdAt: string }>();
  const journeys = new Map<string, any>();
  const messages = new Map<string, any>();
  const news = new Map<string, any>();
  const places = new Map<string, any>();
  const stopped = new Set<string>();
  const counts = new Map<string, number>();
  const timers = new Map<string, { at: Date; job: any }>();
  const queue: any[] = [];
  const sent: any[] = [];
  const notified: any[] = [];
  const asked: any[] = [];
  const logged: string[] = [];
  const waits: number[] = [];
  const state = {
    lease: null as any,
    feed: [] as any[],
    mailErrors: [] as Error[],
    markFails: false,
    page: null as any,
  };
  const read: string[] = [];
  const current = {
    dailyCap: 100,
    perSecond: 1,
    channelId: '',
    announceFrom: '',
    announcePostsFrom: '',
    ...settings,
  };
  const deps: Deps = {
    store: {
      settings: async () => current,
      person: async (id) => people.get(id) ?? null,
      async *people(after) {
        for (const id of [...people.keys()].sort()) if (!after || id > after) yield id;
      },
      stopped: async (id) => stopped.has(id),
      journey: async (id) => journeys.get(id) ?? null,
      async seed(all) {
        for (const one of all)
          if (!journeys.has(one.id)) journeys.set(one.id, structuredClone(one));
      },
      async progress(person, journey, fields) {
        places.set(`${person}/${journey}`, fields);
      },
      async claim(message) {
        const old = messages.get(message.id);
        if (old && old.state !== 'waiting') return false;
        messages.set(message.id, { ...message, state: 'sending' });
        return true;
      },
      async mark(id, value) {
        if (state.markFails) throw named('ThrottlingException', 400);
        messages.get(id).state = value;
      },
      async addLink(link) {
        messages.get(link.id).link = link;
      },
      sentToday: async (day) => counts.get(day) ?? 0,
      async count(day, cap) {
        const n = counts.get(day) ?? 0;
        if (n >= cap) return false;
        counts.set(day, n + 1);
        return true;
      },
      async addNews(one) {
        if (news.has(one.id)) return false;
        news.set(one.id, { ...one });
        return true;
      },
      news: async (kind, id) => (news.get(id)?.kind === kind ? news.get(id) : null),
      async markNews(_kind, id, value) {
        news.get(id).state = value;
      },
      lease: async () => state.lease,
      async saveLease(lease) {
        state.lease = lease;
      },
    },
    async enqueue(jobs) {
      assert.ok(jobs.length <= 10);
      queue.push(...structuredClone(jobs));
    },
    async setTimer({ name, at, job }) {
      assert.match(name, /^[0-9a-zA-Z-_.]{1,64}$/);
      assert.ok(at.getTime() > now);
      if (!timers.has(name)) timers.set(name, { at, job });
    },
    async sendMail(message) {
      const error = state.mailErrors.shift();
      if (error) throw error;
      sent.push(message);
      return 'mail-id';
    },
    async notify(message) {
      notified.push(message);
    },
    youtube: {
      async subscribe(input) {
        asked.push(input);
      },
      feed: async () => state.feed,
    },
    blog: {
      address: BLOG,
      async read(url) {
        read.push(url);
        if (!state.page) throw new Error('The post is not there.');
        return state.page;
      },
    },
    key: KEY,
    site: {
      authorName: 'A. Writer',
      siteName: 'site.example',
      contactAddress: 'contact@site.example',
      siteAddress: SITE,
    },
    workers: 2,
    now: () => new Date(now),
    async wait(ms) {
      waits.push(ms);
    },
    log: (event, fields) => void logged.push(JSON.stringify({ event, ...fields })),
  };
  const join = (email = 'person@example.com') => {
    const id = subscriberId(email);
    people.set(id, { email, token: `token-of-${email}`, createdAt: new Date(now).toISOString() });
    return work({ kind: 'join', person: id }, deps);
  };
  /** Days go by, then the timers that are due and the queue run until nothing is left. */
  const run = async (days = 0) => {
    now += days * DAY;
    for (;;) {
      for (const [name, timer] of [...timers]) {
        if (timer.at.getTime() > now) continue;
        timers.delete(name);
        queue.push(timer.job);
      }
      const job = queue.shift();
      if (!job) return;
      await work(job, deps);
    }
  };
  return {
    deps,
    current,
    people,
    journeys,
    messages,
    news,
    read,
    places,
    stopped,
    timers,
    queue,
    sent,
    notified,
    asked,
    logged,
    waits,
    state,
    join,
    run,
    subjects: () => sent.map((mail) => mail.subject),
  };
}

const newVideo = (fields = {}) => ({
  kind: 'video',
  channel: CHANNEL,
  id: VIDEO,
  title: 'A title',
  published: '2026-12-29T09:59:00.000Z',
  ...fields,
});
const announcing = { channelId: CHANNEL, announceFrom: '2026-12-29T00:00:00.000Z' };

// ---- journeys ------------------------------------------------------------------------------

test('the welcome journey: three emails, at once, on day 3 and on day 10, then it is over', async () => {
  const w = world();
  await w.join();
  assert.deepEqual(w.subjects(), ['You are on the list']);
  assert.equal(w.timers.size, 1);
  await w.run(2.9);
  assert.equal(w.sent.length, 1);
  await w.run(0.2);
  assert.equal(w.sent.length, 2);
  await w.run(6.8);
  assert.equal(w.sent.length, 2);
  await w.run(0.2);
  assert.equal(w.sent.length, 3);
  assert.equal(w.timers.size, 0);
  assert.equal(w.places.get(`${PERSON}/welcome`).state, 'done');
  await w.run(100);
  assert.equal(w.sent.length, 3);
});

test('the same job twice sends one email and sets one timer', async () => {
  const w = world();
  await w.join();
  await work({ kind: 'join', person: PERSON }, w.deps);
  assert.equal(w.sent.length, 1);
  assert.equal(w.timers.size, 1);
  const { job } = [...w.timers.values()][0];
  await work(job, w.deps);
  await work(job, w.deps);
  assert.equal(w.sent.length, 2);
});

test('the journey ends when the person leaves, bounces or complains, and when it is turned off', async () => {
  const left = world();
  await left.join();
  left.people.clear();
  await left.run(20);
  assert.equal(left.sent.length, 1);
  assert.equal(left.places.get(`${PERSON}/welcome`).state, 'left');

  const bounced = world();
  await bounced.join();
  bounced.stopped.add(PERSON);
  await bounced.run(20);
  assert.equal(bounced.sent.length, 1);
  assert.equal(bounced.places.get(`${PERSON}/welcome`).state, 'stopped');

  const off = world();
  await off.join();
  off.journeys.get('welcome').on = false;
  await off.run(20);
  assert.equal(off.sent.length, 1);
});

test('somebody who leaves and comes back starts again, and the old timer does nothing', async () => {
  const w = world();
  await w.join();
  w.people.clear();
  await w.run(1);
  await w.join();
  assert.equal(w.sent.length, 2);
  await w.run(2.5);
  assert.equal(w.sent.length, 2, 'day 3 of the first time round');
  await w.run(1);
  assert.equal(w.sent.length, 3);
});

test('the words and the steps are the owner’s: changed and removed in the table', async () => {
  const w = world();
  await w.join();
  const { steps } = w.journeys.get('welcome');
  steps.splice(1, 1);
  steps[1].subject = 'Something else';
  await w.run(4);
  assert.equal(w.sent.length, 1, 'the timer finds its step gone and goes on to the next');
  await w.run(7);
  assert.deepEqual(w.subjects(), ['You are on the list', 'Something else']);
});

test('the daily cap moves an email to the next morning and loses none', async () => {
  const w = world({ dailyCap: 1 });
  await w.join('a@example.com');
  await w.join('b@example.com');
  assert.equal(w.sent.length, 1);
  const times = [...w.timers.values()].map(({ at }) => at.toISOString());
  assert.ok(times.includes('2026-12-30T07:00:00.000Z'), '8 in the morning in Budapest');
  await w.run(1);
  assert.equal(w.sent.length, 2);
  assert.equal(new Set(w.sent.map((mail) => mail.to)).size, 2);
});

test('what a failed send means: a clear no is tried again, a doubt never is', async () => {
  assert.equal(verdict(named('MessageRejected', 400)), 'refused');
  assert.equal(verdict(named('AccessDeniedException', 403)), 'retry');
  assert.equal(verdict(named('InternalServiceErrorException', 500)), 'unsure');
  assert.equal(verdict(named('TimeoutError')), 'unsure');

  const denied = world();
  denied.state.mailErrors.push(named('AccessDeniedException', 403));
  await assert.rejects(() => denied.join());
  await work({ kind: 'join', person: PERSON }, denied.deps);
  assert.equal(denied.sent.length, 1);

  const broken = world();
  broken.state.mailErrors.push(named('TimeoutError'));
  await broken.join();
  await work({ kind: 'join', person: PERSON }, broken.deps);
  assert.equal(broken.sent.length, 0, 'it may be out already');
  assert.equal(broken.timers.size, 1, 'the next email still comes');

  const busy = world();
  busy.state.mailErrors.push(named('TooManyRequestsException', 429));
  await busy.join();
  assert.equal(busy.sent.length, 1);

  const forgetful = world();
  forgetful.state.markFails = true;
  await forgetful.join();
  forgetful.state.markFails = false;
  await work({ kind: 'join', person: PERSON }, forgetful.deps);
  assert.equal(forgetful.sent.length, 1, 'a lost note does not send it again');
  for (const w of [denied, broken, busy, forgetful]) assert.ok(!w.logged.join().includes('@'));
});

test('two workers together stay at the rate SES allows', async () => {
  const w = world({ perSecond: 1 });
  await w.join();
  assert.deepEqual(w.waits, [2000]);
});

test('jobs that are not whole are dropped, not tried again', async () => {
  const w = world(announcing);
  for (const job of [
    null,
    {},
    { kind: 'other' },
    { kind: 'join', person: 'x' },
    { kind: 'step', person: PERSON },
    { kind: 'video', id: '../..' },
    { kind: 'tell', person: PERSON, video: 7 },
    { kind: 'announce', video: VIDEO },
    { kind: 'announce', post: POST },
    { kind: 'post', id: '../..', url: POST_URL, quiet: '' },
    { kind: 'post', id: POST, url: 'https://evil.example/a/', quiet: '' },
    { kind: 'lease', channel: CHANNEL, seconds: 'x' },
  ])
    await work(job, w.deps);
  assert.equal(w.sent.length + w.queue.length + w.timers.size, 0);
});

// ---- a new video ---------------------------------------------------------------------------

test('announcing is off until the owner turns it on, and an old video never comes back', async () => {
  const w = world({ channelId: CHANNEL });
  await w.join();
  await work(newVideo(), w.deps);
  await w.run();
  assert.equal(w.sent.length, 1, 'the welcome email only');
  assert.equal(w.news.get(VIDEO).state, 'seen');
  w.current.announceFrom = '2026-12-01T00:00:00.000Z';
  await work(newVideo(), w.deps);
  await w.run();
  assert.equal(w.sent.length, 1);
});

test('a new video is told once to everybody on the list, by email and by notification', async () => {
  const w = world(announcing);
  await w.join('a@example.com');
  await w.join('b@example.com');
  w.stopped.add(subscriberId('b@example.com'));
  w.sent.length = 0;
  await work(newVideo({ title: 'One & two' }), w.deps);
  await work(newVideo({ title: 'A changed title' }), w.deps);
  await w.run();
  await work({ kind: 'announce', video: VIDEO }, w.deps);
  await w.run();
  assert.deepEqual(w.subjects(), ['One & two']);
  assert.equal(w.sent[0].to, 'a@example.com');
  assert.ok(w.sent[0].text.includes('“One & two”'));
  assert.equal(w.notified.length, 1);
  // The push function takes it, and its path is a counted link.
  assert.ok(readLinkPath(KEY, checkMessage(w.notified[0]).path));
  const links = [...w.messages.values()].filter((m) => m.kind !== 'journey').map((m) => m.link.url);
  assert.deepEqual(links, Array(2).fill(`https://www.youtube.com/watch?v=${VIDEO}`));
  assert.equal(w.news.get(VIDEO).state, 'announced');
});

test('older videos, other channels and videos from before the switch are not announced', async () => {
  for (const [video, settings] of [
    [newVideo({ published: '2026-12-28T23:00:00Z' }), announcing],
    [
      newVideo({ published: '2026-12-20T00:00:00Z' }),
      { ...announcing, announceFrom: '2026-01-01' },
    ],
    [newVideo({ channel: `UC${'b'.repeat(22)}` }), announcing],
  ] as const) {
    const w = world(settings);
    await w.join();
    await work(video, w.deps);
    assert.equal(w.queue.length, 0);
  }
});

test('an announcement larger than the day goes on the next morning, where it stopped', async () => {
  const w = world(announcing);
  for (let n = 0; n < 25; n += 1) await w.join(`p${n}@example.com`);
  w.sent.length = 0;
  w.timers.clear();
  w.current.dailyCap = 37; // 25 were used by the welcome emails
  await work(newVideo(), w.deps);
  await w.run();
  assert.equal(w.sent.length, 12);
  assert.equal(w.timers.size, 1);
  await w.run(1);
  assert.equal(w.sent.length, 25);
  assert.equal(new Set(w.sent.map((mail) => mail.to)).size, 25);
  assert.equal(w.notified.length, 1);
});

test('turning the switch off stops an announcement that is on its way', async () => {
  const w = world(announcing);
  await w.join();
  await work(newVideo(), w.deps);
  w.current.announceFrom = '';
  await w.run();
  assert.equal(w.sent.length, 1);
});

test('the daily run does nothing without a channel, renews in time and reads the feed', async () => {
  const off = world();
  await work({ kind: 'daily' }, off.deps);
  assert.equal(off.asked.length, 0);
  assert.equal(off.journeys.size, 3, 'the first words are written');

  const w = world(announcing);
  await w.join();
  w.state.feed = [newVideo()];
  await work({ kind: 'daily' }, w.deps);
  assert.equal(w.asked.length, 1);
  assert.equal(readCallbackPath(KEY, new URL(w.asked[0].callback).pathname), CHANNEL);
  await w.run();
  assert.equal(w.sent.length, 2, 'a call that was missed is made good');

  await work({ kind: 'lease', channel: CHANNEL, seconds: 5 * 86_400 }, w.deps);
  await work({ kind: 'daily' }, w.deps);
  assert.equal(w.asked.length, 1, 'enough is left');
  await w.run(3);
  await work({ kind: 'daily' }, w.deps);
  assert.equal(w.asked.length, 2);

  w.deps.youtube.subscribe = async () => {
    throw new Error('the hub is down');
  };
  await work({ kind: 'daily' }, w.deps);
  assert.ok(w.logged.some((line) => line.includes('hub_failed')));
});

// ---- a new post ----------------------------------------------------------------------------

const newPost = (fields = {}) => ({ kind: 'post', id: POST, url: POST_URL, quiet: '', ...fields });
const page = (fields = {}) => ({
  title: 'A post',
  excerpt: 'What it is about.',
  published: '2026-12-29T09:59:00.000Z',
  open: true,
  ...fields,
});
const postsOn = { announcePostsFrom: '2026-12-29T00:00:00.000Z' };

test('a new post is told once, with the words of its page, however often it is published', async () => {
  const w = world(postsOn);
  await w.join();
  w.sent.length = 0;
  w.timers.clear();
  w.state.page = page({ title: 'One {excerpt} & two' });
  await work(newPost(), w.deps);
  await work(newPost(), w.deps);
  await w.run();
  w.state.page = page({ title: 'Published again' });
  await work(newPost(), w.deps);
  await w.run();
  assert.deepEqual(w.subjects(), ['One {excerpt} & two']);
  assert.ok(w.sent[0].text.includes('What it is about.'));
  assert.equal(w.sent[0].kind, 'post');
  assert.match(w.sent[0].headers['List-Unsubscribe'], /unsubscribe/);
  assert.equal(w.notified.length, 1);
  assert.equal(w.notified[0].title, 'A new post is on the blog');
  const told = [...w.messages.values()].filter((m) => m.kind !== 'journey');
  assert.deepEqual(
    told.map((m) => [m.about, m.link.url]),
    Array(2).fill([`post#${POST}`, POST_URL]),
  );
  assert.equal(w.news.get(POST).state, 'announced');
});

test('no email for a post: switched off, kept quiet, for members, or old; and none later', async () => {
  for (const [settings, job, found] of [
    [{}, {}, page()],
    [postsOn, { quiet: 'no-email' }, page()],
    [postsOn, {}, page({ open: false })],
    [postsOn, {}, page({ published: '2026-12-28T23:00:00.000Z' })],
    [{ announcePostsFrom: '2026-01-01' }, {}, page({ published: '2026-12-20T00:00:00.000Z' })],
    // The switch for videos is another one.
    [announcing, {}, page()],
  ] as const) {
    const w = world(settings);
    await w.join();
    w.state.page = found;
    await work(newPost(job), w.deps);
    assert.equal(w.news.get(POST).state, 'seen');
    w.current.announcePostsFrom = postsOn.announcePostsFrom;
    w.state.page = page();
    await work(newPost(), w.deps);
    await w.run();
    assert.equal(w.sent.length, 1, 'the welcome email only');
    assert.equal(w.notified.length, 0);
  }
});

test('a post the public cannot read yet goes back to the queue and is not lost', async () => {
  const w = world(postsOn);
  await w.join();
  await assert.rejects(() => work(newPost(), w.deps));
  assert.equal(w.news.size, 0);
  w.state.page = page();
  await work(newPost(), w.deps);
  await w.run();
  assert.deepEqual(w.subjects(), ['You are on the list', 'A post']);
  const quiet = world();
  await work(newPost(), quiet.deps);
  assert.equal(quiet.read.length, 0, 'while it is off, the blog is not even asked');
});

test('a post for more people than the day allows goes on the next morning', async () => {
  const w = world(postsOn);
  for (let n = 0; n < 5; n += 1) await w.join(`p${n}@example.com`);
  w.sent.length = 0;
  w.timers.clear();
  w.current.dailyCap = 7;
  w.state.page = page();
  await work(newPost(), w.deps);
  await w.run();
  assert.equal(w.sent.length, 2);
  await w.run(1);
  assert.equal(new Set(w.sent.map((mail) => mail.to)).size, 5);
  assert.equal(w.sent.length, 5);
});

test('the numbers of messages stay what they were: the console makes them too', async () => {
  const w = world({ ...announcing, ...postsOn });
  await w.join();
  w.state.page = page();
  await work(newVideo(), w.deps);
  await work(newPost(), w.deps);
  await w.run();
  const number = (...parts: string[]) =>
    createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32);
  for (const id of [
    number('step', 'welcome', PERSON, '2026-12-29T10:00:00.000Z', '1'),
    number('video', VIDEO, PERSON),
    number('push', VIDEO),
    number('post', POST, PERSON),
    number('push', POST),
  ])
    assert.ok(w.messages.has(id));
  assert.equal(w.messages.size, 5);
});

test('only a post of the blog itself is an address to read', () => {
  assert.equal(postAddress(POST_URL, BLOG), POST_URL);
  for (const bad of [
    'https://blog.example.evil.example/a/',
    'https://blog.example@evil.example/a/',
    'https://x@blog.example/a/',
    'https://blog.example:8443/a/',
    'http://blog.example/a/',
    `${BLOG}/`,
    `${BLOG}//evil.example/`,
    `${BLOG}/a/../`,
    `${BLOG}/a/?x=1`,
    `${BLOG}/a/#x`,
    `${BLOG}/p/123/`,
    `${BLOG}/x/../ghost/api/`,
    'http://169.254.169.254/latest/meta-data/',
    7,
  ])
    assert.equal(postAddress(bad, BLOG), null, String(bad));
});

const pageOf = (type = 'article', more = '') => `<html><head>
<meta property="og:type" content="${type}">
<meta property="og:title" content="It&#x27;s &quot;here&quot; &amp; new">
<meta property="og:description" content="Short.">
<meta property="article:published_time" content="2026-12-28T09:00:00.000Z"></head>${more}</html>`;

test('the page of a post is read as a stranger, and nothing else passes for one', async () => {
  assert.deepEqual(readPage(pageOf()), {
    title: 'It\'s "here" & new',
    excerpt: 'Short.',
    published: '2026-12-28T09:00:00.000Z',
    open: true,
  });
  assert.equal(readPage(pageOf('article', '<aside class="gh-post-upgrade-cta">'))!.open, false);
  assert.equal(readPage(pageOf('website')), null);
  assert.equal(readPage('<html>'), null);

  const asked: any[] = [];
  const blog = (body: string, status = 200) =>
    makeBlog(async (url, init) => {
      asked.push([url, init?.redirect]);
      return new Response(body, { status });
    }, BLOG);
  assert.equal((await blog(pageOf()).read(POST_URL)).excerpt, 'Short.');
  assert.deepEqual(asked, [[POST_URL, 'error']]);
  await assert.rejects(() => blog(pageOf(), 404).read(POST_URL));
  await assert.rejects(() => blog('x'.repeat(3_000_001)).read(POST_URL));
  await assert.rejects(() => blog(pageOf('website')).read(POST_URL));
  asked.length = 0;
  await assert.rejects(() => blog(pageOf()).read('https://evil.example/a/'));
  assert.equal(asked.length, 0);
});

const feed = (entries: string) => `<?xml version="1.0"?><feed>${entries}</feed>`;
const entry = (id = VIDEO, title = 'Cats &amp; &#39;dogs&#39;', channel = CHANNEL) =>
  `<entry><id>yt:video:${id}</id><yt:videoId>${id}</yt:videoId><yt:channelId>${channel}</yt:channelId>
  <title>${title}</title><published>2026-12-29T09:59:00+00:00</published></entry>`;

test('the feed is read, and what is not whole or not ours is left out', () => {
  const xml = feed(
    entry() +
      entry('short') +
      entry('bbbbbbbbbbb', '') +
      entry('ccccccccccc', 'x', `UC${'z'.repeat(22)}`),
  );
  assert.deepEqual(readFeed(xml, CHANNEL), [
    { channel: CHANNEL, id: VIDEO, title: "Cats & 'dogs'", published: '2026-12-29T09:59:00.000Z' },
  ]);
  assert.deepEqual(readFeed('<at:deleted-entry ref="yt:video:abc"/>', CHANNEL), []);
  assert.equal(oneLine('a\r\nBcc: x@example.com', 100), 'a Bcc: x@example.com');
  assert.equal([...oneLine('é'.repeat(200), 100)].length, 100);
});

test('what the hub and YouTube are asked', async () => {
  const calls: any[] = [];
  const youtube = makeYoutube(async (url, init) => {
    calls.push({ url, body: init?.body });
    return new Response(feed(entry()), { status: 200 });
  });
  await youtube.subscribe({ channel: CHANNEL, callback: `${SITE}/x`, secret: 's' });
  assert.equal(calls[0].body.get('hub.topic'), topicOf(CHANNEL));
  assert.equal(calls[0].body.get('hub.mode'), 'subscribe');
  assert.equal((await youtube.feed(CHANNEL)).length, 1);
  assert.ok(calls[1].url.endsWith(CHANNEL));
  const down = makeYoutube(async () => new Response('', { status: 503 }));
  await assert.rejects(() => down.feed(CHANNEL));
});

// ---- the public function -------------------------------------------------------------------

const MESSAGE = 'a'.repeat(32);
const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari/605.1.15';

const SECRET = 'the-secret-of-the-blog-in-the-tests';

function front(
  url = 'https://www.youtube.com/watch?v=abcdefghijk',
  secret: string | null = SECRET,
) {
  const clicks: string[] = [];
  const jobs: any[] = [];
  const looked: string[] = [];
  const logged: string[] = [];
  const deps: PublicDeps = {
    store: {
      async link(id, n) {
        looked.push(id);
        return id === MESSAGE && n === 1 ? { url, countFrom: '2026-12-29T09:00:20.000Z' } : null;
      },
      async click(_id, _n, by) {
        clicks.push(by);
      },
    },
    enqueue: async (list) => void jobs.push(...list),
    key: KEY,
    blog: { address: BLOG, secret: async () => secret },
    now: () => new Date('2026-12-29T10:00:00Z'),
    log: (event, fields) => void logged.push(JSON.stringify({ event, ...fields })),
  };
  const ask = (
    method: string,
    address: string,
    headers: Record<string, string> = { 'user-agent': BROWSER },
    body = '',
  ) => {
    const { pathname, searchParams } = new URL(address, SITE);
    return answer(
      { method, path: pathname, query: searchParams, headers, body: Buffer.from(body) },
      deps,
    );
  };
  return { deps, clicks, jobs, looked, logged, ask };
}

test('a link counts the click and goes only where the message says', async () => {
  const f = front();
  const good = linkPath(KEY, MESSAGE, 1);
  const found = await f.ask('GET', `${good}?to=https://evil.example/`);
  assert.equal(found.status, 303);
  assert.equal(found.headers.location, 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(found.headers['cache-control'], 'no-store');
  assert.deepEqual(f.clicks, ['person']);

  f.looked.length = 0;
  for (const bad of [
    good.slice(0, -5) + 'AAAAA',
    good.replace('/1/', '/2/'),
    good.replace('aaaa', 'baaa'),
    linkPath('another key', MESSAGE, 1),
    '/api/v1/go/https://evil.example/',
    '/api/v1/go/',
  ])
    assert.equal((await f.ask('GET', bad)).status, 404, bad);
  assert.equal(f.looked.length, 0, 'a wrong signature never reaches the table');

  assert.equal((await f.ask('GET', linkPath(KEY, 'b'.repeat(32), 1))).status, 404);
  assert.equal((await front('javascript:alert(1)').ask('GET', good)).status, 404);
});

test('robots are counted apart: what says so, a prefetch, a HEAD, and the first seconds', async () => {
  const f = front();
  const link = linkPath(KEY, MESSAGE, 1);
  await f.ask('HEAD', link);
  await f.ask('GET', link, {});
  await f.ask('GET', link, { 'user-agent': 'Googlebot/2.1' });
  await f.ask('GET', link, { 'user-agent': BROWSER, 'sec-purpose': 'prefetch;prerender' });
  await f.ask('GET', link, { 'user-agent': BROWSER, 'sec-fetch-dest': 'empty' });
  f.deps.now = () => new Date('2026-12-29T09:00:05Z');
  assert.equal((await f.ask('GET', link)).status, 303, 'they are sent on all the same');
  assert.deepEqual(f.clicks, Array(6).fill('robot'));
  const request = { method: 'GET', path: '', query: new URLSearchParams(), body: Buffer.alloc(0) };
  const headers = { 'user-agent': BROWSER, 'sec-fetch-dest': 'document' };
  assert.ok(!isRobot({ ...request, headers }));
});

test('a click that cannot be counted still goes on', async () => {
  const f = front();
  f.deps.store.click = async () => {
    throw named('ThrottlingException');
  };
  assert.equal((await f.ask('GET', linkPath(KEY, MESSAGE, 1))).status, 303);
  assert.ok(!f.logged.join().includes('@'));
});

test('the hub gets its answer only for the channel that was asked for', async () => {
  const f = front();
  const ask = (fields: Record<string, string>, address = callbackPath(KEY, CHANNEL)) =>
    f.ask('GET', `${address}?${new URLSearchParams(fields)}`);
  const good = {
    'hub.mode': 'subscribe',
    'hub.topic': topicOf(CHANNEL),
    'hub.challenge': 'abc123',
    'hub.lease_seconds': '432000',
  };
  const agreed = await ask(good);
  assert.equal(agreed.status, 200);
  assert.equal(agreed.body, 'abc123');
  assert.ok(agreed.headers['content-type'].startsWith('text/plain'));
  assert.deepEqual(f.jobs, [{ kind: 'lease', channel: CHANNEL, seconds: 432000 }]);
  for (const bad of [
    { ...good, 'hub.mode': 'unsubscribe' },
    { ...good, 'hub.topic': 'https://www.youtube.com/other' },
    { ...good, 'hub.challenge': '' },
  ])
    assert.equal((await ask(bad)).status, 404);
  assert.equal((await ask(good, `/api/v1/youtube/${CHANNEL}/${'x'.repeat(22)}`)).status, 404);
  assert.equal(f.jobs.length, 1);
});

test('a notice counts only with the hub’s signature', async () => {
  const f = front();
  const body = feed(entry());
  const address = callbackPath(KEY, CHANNEL);
  const signed = (algorithm: string, secret: string) => ({
    'x-hub-signature': `${algorithm}=${createHmac(algorithm, secret).update(body).digest('hex')}`,
  });
  for (const headers of [{}, signed('sha1', 'wrong'), { 'x-hub-signature': 'md5=00' }])
    assert.equal((await f.ask('POST', address, headers as any, body)).status, 202);
  const right = hubSecret(KEY, CHANNEL);
  await f.ask('POST', address, signed('sha1', right), `${body} `);
  assert.equal(f.jobs.length, 0);
  await f.ask('POST', address, signed('sha1', right), body);
  await f.ask('POST', address, signed('sha256', right), body);
  assert.equal(f.jobs.length, 2);
  assert.equal(f.jobs[0].kind, 'video');
  assert.equal(f.jobs[0].id, VIDEO);
});

/** What Ghost sends, and how it signs it (webhook-trigger.js in 6.85). */
function call(post = {}, { event = 'post.published', secret = SECRET, at = AT } = {}) {
  const current = { id: POST, url: POST_URL, status: 'published', visibility: 'public', tags: [] };
  const body = JSON.stringify({ event, post: { current: { ...current, ...post }, previous: {} } });
  const t = Date.parse(at);
  const mac = createHmac('sha256', secret).update(`${body}${t}`).digest('hex');
  return { body, headers: { 'x-ghost-signature': `sha256=${mac}, t=${t}` } };
}

test('the blog is heard only with its signature, and only while it is new', async () => {
  const f = front();
  const good = call();
  assert.equal((await f.ask('POST', `${GHOST}/`, good.headers, good.body)).status, 202);
  assert.deepEqual(f.jobs, [{ kind: 'post', id: POST, url: POST_URL, quiet: '' }]);
  f.jobs.length = 0;
  const signature = good.headers['x-ghost-signature'];
  for (const [headers, body] of [
    [{}, good.body],
    [good.headers, `${good.body} `],
    [call({}, { secret: 'another secret' }).headers, good.body],
    [
      { 'x-ghost-signature': signature.replace(/\d$/, (n) => String((Number(n) + 1) % 10)) },
      good.body,
    ],
    [{ 'x-ghost-signature': signature.split(',')[0] }, good.body],
    [call({}, { at: '2026-12-29T09:54:59.000Z' }).headers, call().body],
    [call({}, { at: '2026-12-29T10:05:01.000Z' }).headers, call().body],
  ] as const)
    assert.equal((await f.ask('POST', GHOST, headers as any, body)).status, 401);
  const long = call({ html: 'x'.repeat(3_000_000) });
  assert.equal((await f.ask('POST', GHOST, long.headers, long.body)).status, 401);
  assert.equal((await f.ask('GET', GHOST)).status, 404);
  const off = front(undefined, null);
  assert.equal((await off.ask('POST', GHOST, good.headers, good.body)).status, 404);
  assert.equal(f.jobs.length + off.jobs.length, 0);
});

test('from the blog only a published post counts, and its tags can only keep it quiet', async () => {
  const quiet = async (post: object, more = {}) => {
    const f = front();
    const { headers, body } = call(post, more);
    assert.equal((await f.ask('POST', GHOST, headers, body)).status, 202);
    return f.jobs[0]?.quiet;
  };
  assert.equal(await quiet({ tags: [{ name: 'Email', slug: 'email' }] }), '');
  assert.equal(await quiet({ tags: [{ name: '#no-email', slug: 'hash-no-email' }] }), 'no-email');
  assert.equal(await quiet({ tags: [{ name: '#Sample', slug: 'hash-sample-2' }] }), 'sample');
  assert.equal(await quiet({ visibility: 'members' }), 'members only');
  assert.equal(await quiet({ visibility: undefined }), 'members only');
  assert.equal(await quiet({ tags: undefined }), 'no tags');
  for (const nothing of [{ status: 'sent' }, { id: 'x' }, { url: 'https://evil.example/a/' }])
    assert.equal(await quiet(nothing), undefined);
  assert.equal(await quiet({}, { event: 'post.published.edited' }), undefined);
});

test('the secret of the blog: none is remembered too, and a short one does not count', async () => {
  let now = Date.parse(AT);
  let value: string | undefined;
  const c = client(() => {
    if (value === undefined) throw named('ParameterNotFound', 400);
    return { Parameter: { Value: value } };
  });
  const secret = makeSecret(c.client, '/s', () => new Date(now));
  assert.equal(await secret(), null);
  value = SECRET;
  assert.equal(await secret(), null);
  assert.equal(c.asked.length, 1);
  now += 5 * 60_000;
  assert.equal(await secret(), SECRET);
  value = 'short';
  now += 5 * 60_000;
  assert.equal(await secret(), null);
});

// ---- what SES reports ----------------------------------------------------------------------

test('a lasting bounce and a spam report stop the person; a full mailbox does not', async () => {
  const seen: any[] = [];
  const logged: string[] = [];
  const deps = {
    store: {
      outcome: async (...input: any[]) => void seen.push(['outcome', ...input]),
      stop: async (...input: any[]) => void seen.push(['stop', ...input]),
    },
    now: () => new Date('2026-12-29T10:00:00Z'),
    log: (event: string, fields?: object) => void logged.push(JSON.stringify({ event, ...fields })),
  };
  const at = '2026-12-29T10:00:00.000Z';
  const send = async (type: string, more: object, tags: object = { msg: [MESSAGE] }) => {
    seen.length = 0;
    const mail = { destination: ['A <Person@Example.com>'], tags };
    await record({ 'detail-type': type, detail: { mail, ...more } }, deps);
    return [...seen];
  };
  const lasting = { bounce: { bounceType: 'Permanent' } };
  assert.deepEqual(await send('Email Bounced', lasting), [
    ['stop', PERSON, 'bounced', at],
    ['outcome', MESSAGE, 'bounced', at, 'Permanent'],
  ]);
  assert.equal((await send('Email Bounced', { bounce: { bounceType: 'Transient' } })).length, 1);
  assert.equal((await send('Email Complaint Received', { complaint: {} })).length, 2);
  const notSpam = { complaint: { complaintFeedbackType: 'not-spam' } };
  assert.equal((await send('Email Complaint Received', notSpam))[0][0], 'outcome');
  assert.equal((await send('Email Delivered', {}))[0][2], 'delivered');
  // Mail of another module: the person is stopped, and there is no message to write to.
  assert.equal((await send('Email Bounced', lasting, {})).length, 1);
  assert.equal((await send('Email Opened', {})).length, 0);
  assert.ok(!logged.join().toLowerCase().includes('person@'));
});

// ---- the emails: how they look is in emails.test.ts -------------------------------------------

test('a button goes to the site or to an https address, and nowhere else', () => {
  const video = 'https://www.youtube.com/x';
  assert.equal(destination('/videos/', SITE), `${SITE}/videos/`);
  assert.equal(destination('https://example.org/a', SITE), 'https://example.org/a');
  assert.equal(destination('{video}', SITE, video), video);
  assert.equal(destination('{post}', SITE, POST_URL), POST_URL);
  for (const bad of [
    '',
    '{video}',
    '//evil.example',
    'http://a.co',
    'javascript:x',
    'https://a@b.co/',
  ])
    assert.equal(destination(bad, SITE), null, bad);
});

// ---- what AWS is asked ---------------------------------------------------------------------

function client(answers: (input: any, name: string) => any = () => ({})) {
  const asked: any[] = [];
  return {
    asked,
    client: {
      async send(command: any): Promise<any> {
        asked.push(command.input);
        return answers(command.input, command.constructor.name);
      },
    },
  };
}
class Command {
  constructor(readonly input: any) {}
}

test('the worker’s table requests: one email per claim, keys only from the list of people', async () => {
  const c = client((_, name) =>
    name === 'ScanCommand' ? { Items: [{ pk: { S: 'sub#one' } }] } : {},
  );
  const store = makeStore(c.client as any, { messages: 'm', people: 'p' });
  const message = { id: 'i', kind: 'journey', about: 'welcome#1', person: 'x' };
  assert.ok(await store.claim({ ...message, day: '2026-12-29', at: AT }));
  assert.equal(c.asked[0].Item.pk.S, 'MSG#i');
  assert.equal(c.asked[0].ConditionExpression, 'attribute_not_exists(pk) OR #state = :waiting');
  const people = [];
  for await (const id of store.people('zero')) people.push(id);
  assert.deepEqual(people, ['one']);
  assert.equal(c.asked[1].ProjectionExpression, 'pk');
  assert.equal(c.asked[1].Select, 'SPECIFIC_ATTRIBUTES');
  assert.equal(c.asked[1].ExclusiveStartKey.pk.S, 'sub#zero');
  assert.deepEqual(await store.settings(), {
    dailyCap: 150,
    perSecond: 1,
    channelId: '',
    announceFrom: '',
    announcePostsFrom: '',
  });
  const refuse = client(() => {
    throw named('ConditionalCheckFailedException', 400);
  });
  const full = makeStore(refuse.client as any, { messages: 'm', people: 'p' });
  assert.equal(await full.count('2026-12-29', 5), false);
  assert.equal(await full.count('2026-12-29', 0), false);
  assert.equal(refuse.asked.length, 1, 'a cap of 0 asks nothing');
});

test('a post and a video are kept side by side, each under its own kind', async () => {
  const items = new Map<string, any>();
  const c = client((input, name) => {
    if (name === 'PutItemCommand') items.set(input.Item.pk.S, input.Item);
    return { Item: items.get(input.Key?.pk.S) };
  });
  const store = makeStore(c.client as any, { messages: 'm', people: 'p' });
  const { title, excerpt, published } = page();
  const kept = { kind: 'post' as const, id: POST, url: POST_URL, title, excerpt, published };
  await store.addNews({ ...kept, state: 'new', seenAt: AT });
  assert.equal(c.asked[0].ConditionExpression, 'attribute_not_exists(pk)');
  assert.deepEqual([...items.keys()], [`POST#${POST}`]);
  assert.deepEqual(await store.news('post', POST), { ...kept, state: 'new' });
  await store.addNews({ ...newVideo(), kind: 'video', state: 'new', seenAt: AT });
  assert.equal(items.get(`VIDEO#${VIDEO}`).channel.S, CHANNEL);
  assert.equal(await store.news('video', 'zzzzzzzzzzz'), null);
});

test('the first words come back from the table as they went in, and are written once', async () => {
  const items = new Map<string, any>();
  const c = client((input, name) => {
    if (name === 'PutItemCommand') items.set(`${input.Item.pk.S}/${input.Item.sk.S}`, input.Item);
    if (name === 'GetItemCommand')
      return { Item: items.get(`${input.Key.pk.S}/${input.Key.sk.S}`) };
    const pk = input.ExpressionAttributeValues?.[':pk']?.S;
    return { Items: [...items.values()].filter((item) => item.pk.S === pk) };
  });
  const store = makeStore(c.client as any, { messages: 'm', people: 'p' });
  await store.seed(DEFAULT_JOURNEYS);
  for (const journey of DEFAULT_JOURNEYS)
    assert.deepEqual(await store.journey(journey.id), journey);
  items.delete('JOURNEY#welcome/STEP#02');
  await store.seed(DEFAULT_JOURNEYS);
  assert.equal((await store.journey('welcome'))!.steps.length, 2, 'a deleted step stays deleted');
});

test('clicks, outcomes, timers, the queue, the mail and the key', async () => {
  const c = client();
  const clicks = makePublicStore(c.client as any, 'm');
  await clicks.click('i', 1, 'robot', AT);
  assert.equal(c.asked.length, 1);
  assert.equal(c.asked[0].Key.sk.S, 'EVENT#robot-1');
  await clicks.click('i', 1, 'person', AT);
  assert.equal(c.asked[2].ConditionExpression, 'attribute_exists(pk)');

  c.asked.length = 0;
  await makeEventStore(c.client as any, 'm').stop('x', 'spam', AT);
  assert.deepEqual(c.asked[0].Key, { pk: { S: 'PERSON#x' }, sk: { S: 'STOPPED' } });

  c.asked.length = 0;
  const target = { group: 'g', roleArn: 'r', queueArn: 'q' };
  const timer = { name: 'n', at: new Date('2027-01-01T04:00:00.500Z'), job: { kind: 'step' } };
  await makeTimers(c.client, Command, target)(timer);
  assert.equal(c.asked[0].ScheduleExpression, 'at(2027-01-01T04:00:00)');
  assert.equal(c.asked[0].ActionAfterCompletion, 'DELETE');
  const there = client(() => {
    throw named('ConflictException', 409);
  });
  await makeTimers(there.client, Command, target)(timer);

  c.asked.length = 0;
  await makeQueue(c.client, Command, 'url')([{ kind: 'daily' }]);
  assert.equal(c.asked[0].Entries[0].MessageBody, '{"kind":"daily"}');
  const partly = client(() => ({ Failed: [{}] }));
  await assert.rejects(() => makeQueue(partly.client, Command, 'url')([{}]));
  await makeStart(c.client, Command, 'url').start(PERSON);
  assert.deepEqual(JSON.parse(c.asked[1].MessageBody), { kind: 'join', person: PERSON });

  const mail = client(() => ({ MessageId: 'id' }));
  const send = makeMail(mail.client, { from: 'f', replyTo: 'r', configurationSet: 'set' });
  const message = { to: 'a@b.co', id: MESSAGE, kind: 'video', subject: 's', text: 't', html: 'h' };
  assert.equal(await send({ ...message, headers: { X: 'y' } }), 'id');
  assert.equal(mail.asked[0].ConfigurationSetName, 'set');
  assert.deepEqual(mail.asked[0].EmailTags[0], { Name: 'msg', Value: MESSAGE });

  let value: string | undefined;
  const ssm = client((input, name) => {
    if (name === 'PutParameterCommand') value = input.Value;
    else if (!value) throw named('ParameterNotFound', 400);
    return { Parameter: { Value: value } };
  });
  const made = await readOrMakeKey(ssm.client, '/k');
  assert.equal(Buffer.from(made, 'base64url').length, 32);
  assert.equal(ssm.asked[1].Overwrite, false);
  assert.equal(ssm.asked[1].Type, 'SecureString');
  assert.equal(await readOrMakeKey(ssm.client, '/k'), made);
});

test('the entry files load, and fail without saying more than they should', async () => {
  // No settings here, so both stop before they reach AWS.
  await assert.rejects(
    () => workerHandler({ Records: [{ body: '{"kind":"daily"}' }] }),
    /^Error: The job goes back to the queue\.$/,
  );
  const event = (rawPath: string) => ({ rawPath, requestContext: { http: { method: 'GET' } } });
  const pressed = await publicHandler(event('/api/v1/go/x'));
  assert.equal(pressed.statusCode, 303);
  assert.equal((await publicHandler(event('/api/v1/youtube/x'))).statusCode, 500);
});

// ---- the construct -------------------------------------------------------------------------

function synth(stage: 'prod' | 'staging' = 'prod', withPush = true) {
  const outdir = fs.mkdtempSync(path.join(os.tmpdir(), 'imswarnil-messages-'));
  const cdkJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cdk.json'), 'utf8'));
  const app = new App({ outdir, context: cdkJson.context });
  const stack = new Stack(app, 'Test', {
    env: { account: identity.accountId, region: identity.region },
  });
  const httpApi = new apigw.HttpApi(stack, 'Api', { createDefaultStage: false });
  // The same words AppStack has for its API.
  Validations.of(httpApi).acknowledge({ id: 'AwsSolutions-APIG4', reason: 'As in AppStack.' });
  const messages = new Messages(stack, 'Messages', {
    identity,
    config,
    stage,
    siteAddress: SITE,
    httpApi,
    peopleTable: dynamodb.Table.fromTableName(stack, 'People', 'newsletter'),
    pushFunction: withPush
      ? lambda.Function.fromFunctionName(stack, 'Push', 'imswarnil-newsletter-push')
      : undefined,
  });
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
  return { app, stack, messages };
}

const rightsOf = (template: Template, role: string) =>
  resourcesOfType(template, 'AWS::IAM::Policy')
    .filter((p) => JSON.stringify(p.Properties.Roles).includes(role))
    .flatMap((p) => statements(p.Properties.PolicyDocument));
const actionsOf = (list: any[]): string[] => list.flatMap((s) => s.Action);

test('the security checks pass, for both stages, with and without notifications', () => {
  for (const { app } of [synth(), synth('staging', false)]) assert.doesNotThrow(() => app.synth());
});

test('the table is kept, limited and restorable; the queues are closed', () => {
  const template = Template.fromStack(synth().stack);
  const table = onlyResource(template, 'AWS::DynamoDB::Table');
  assert.equal(table.Properties.TableName, 'imswarnil-messages');
  assert.equal(table.Properties.BillingMode, 'PAY_PER_REQUEST');
  assert.equal(table.Properties.OnDemandThroughput.MaxWriteRequestUnits, 50);
  assert.equal(table.Properties.DeletionProtectionEnabled, true);
  assert.equal(table.Properties.PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled, true);
  assert.equal(table.Properties.TimeToLiveSpecification.AttributeName, 'expiresAt');
  assert.equal(table.DeletionPolicy, 'Retain');
  const queues = resourcesOfType(template, 'AWS::SQS::Queue');
  assert.equal(queues.length, 2);
  for (const queue of queues) assert.equal(queue.Properties.SqsManagedSseEnabled, true);
  const policies = JSON.stringify(template.findResources('AWS::SQS::QueuePolicy'));
  assert.ok(policies.includes('aws:SecureTransport'));
});

test('two jobs at a time, and no reserved concurrency: a new project has 10 in all', () => {
  const template = Template.fromStack(synth().stack);
  const mapping = onlyResource(template, 'AWS::Lambda::EventSourceMapping');
  assert.equal(mapping.Properties.ScalingConfig.MaximumConcurrency, 2);
  assert.equal(mapping.Properties.BatchSize, 1);
  const functions = resourcesOfType(template, 'AWS::Lambda::Function');
  assert.equal(functions.length, 3);
  for (const fn of functions) assert.equal(fn.Properties.ReservedConcurrentExecutions, undefined);
});

test('one timer a day, and timers that can only put a job in the queue', () => {
  const template = Template.fromStack(synth().stack);
  const daily = onlyResource(template, 'AWS::Scheduler::Schedule').Properties;
  assert.equal(daily.ScheduleExpression, 'cron(0 9 * * ? *)');
  assert.deepEqual(actionsOf(rightsOf(template, 'TimerRole')), ['sqs:SendMessage']);
  const role = resourcesOfType(template, 'AWS::IAM::Role').find(
    (r) => r.Properties.RoleName === 'imswarnil-messages-timers',
  )!;
  const [trust] = statements(role.Properties.AssumeRolePolicyDocument);
  assert.ok(
    trust.Condition.StringEquals['aws:SourceArn'].endsWith(':schedule-group/imswarnil-messages'),
  );
});

test('the public function reaches messages only: no list, no person, no mail', () => {
  const rights = rightsOf(Template.fromStack(synth().stack), 'Messagespublic');
  assert.deepEqual(
    actionsOf(rights)
      .filter((a) => !a.startsWith('logs:'))
      .sort(),
    [
      'dynamodb:GetItem',
      'dynamodb:UpdateItem',
      'sqs:SendMessage',
      'ssm:GetParameter',
      'ssm:GetParameter',
    ],
  );
  const secret = rights.find((s) => s.Sid === 'ReadTheSecretOfTheBlog');
  assert.ok(secret.Resource.endsWith(':parameter/imswarnil/prod/ghost/webhook-secret'));
  const table = rights.find((s) => s.Sid === 'FindALinkAndCountAClick');
  assert.deepEqual(table.Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys'], ['MSG#*']);
  assert.ok(!JSON.stringify(rights).includes('table/newsletter'));
});

test('the events function only writes; the worker cannot delete, and lists keys only', () => {
  const template = Template.fromStack(synth().stack);
  const events = actionsOf(rightsOf(template, 'Messagesevents'));
  assert.ok(events.includes('dynamodb:UpdateItem'));
  assert.ok(
    !events.some((a) => /dynamodb:(Get|Query|Scan|Put|Delete)|ses:/.test(a)),
    events.join(),
  );
  const worker = rightsOf(template, 'Messagesworker');
  assert.ok(!actionsOf(worker).some((a) => /Delete(Item|Schedule|Parameter)|\*$/.test(a)));
  const scan = worker.find((s) => s.Action === 'dynamodb:Scan');
  assert.deepEqual(scan.Condition['ForAllValues:StringEquals']['dynamodb:Attributes'], ['pk']);
  const send = worker.find((s) => s.Action === 'ses:SendEmail');
  assert.equal(send.Condition.StringEquals['ses:FromAddress'], 'no-reply@imswarnil.com');
  assert.equal(send.Resource.length, 2);
  for (const role of resourcesOfType(template, 'AWS::IAM::Role'))
    assert.ok(role.Properties.PermissionsBoundary.endsWith(':policy/imswarnil-limit'));
});

test('SES reports four things for this stage only, and opens are not among them', () => {
  const template = Template.fromStack(synth('staging').stack);
  const events = onlyResource(template, 'AWS::SES::ConfigurationSetEventDestination').Properties
    .EventDestination;
  assert.deepEqual(events.MatchingEventTypes.sort(), ['bounce', 'complaint', 'delivery', 'reject']);
  const rule = onlyResource(template, 'AWS::Events::Rule').Properties.EventPattern;
  assert.deepEqual(rule.detail.mail.tags['ses:configuration-set'], ['imswarnil-messages-staging']);
});

test('the newsletter can be allowed to start a journey, and nothing more', () => {
  const { app, stack, messages } = synth();
  const caller = new SmallFunction(stack, 'Caller', {
    identity,
    stage: 'prod',
    name: 'caller',
    handler: 'newsletter/api.handler',
    description: 'test',
    timeout: Duration.seconds(3),
    environment: {},
  });
  messages.allowStart(caller);
  assert.doesNotThrow(() => app.synth());
  const rights = actionsOf(rightsOf(Template.fromStack(stack), 'Caller'));
  assert.deepEqual(
    rights.filter((a) => !a.startsWith('logs:')),
    ['sqs:SendMessage'],
  );
});
