/** The videos, the owner's settings, and the places for adverts. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advert, inText, letIn } from '../../../edge/adverts.js';
import { arranged } from '../../../edge/home.js';
import { DEFAULTS, HOME_PARTS, ordered, settled } from '../../../edge/settings.js';
import { clock, FIRST, thumb, type Video, videoPage, videosPage } from '../../../edge/videos.js';
import worker from '../../../edge/worker.js';

const HOME = 'https://imswarnil.com';
const units = { display: '1234567890', article: '1234567891', feed: '1234567892' };
const withAds = settled('site', { adUnits: units });
const none = settled('site', null);
const evil: Video = {
  ...FIRST[0]!,
  title: '<b>"x"</b>',
  slug: 'evil',
  words: '<script>x</script>',
  links: [{ name: 'x', address: 'javascript:alert(1)' }],
  comments: [
    {
      name: '<i>',
      words: '<img src=x onerror=1>',
      likes: 3,
      at: '2026-01-01T00:00:00Z',
      answer: '',
    },
  ],
};

test('the page with all of them plays nothing, and leads to a page for each', () => {
  const { main } = videosPage(FIRST, DEFAULTS.video, none);
  assert.doesNotMatch(main, /data-youtube|data-start|<iframe|ytimg/);
  assert.match(main, /href="\/videos\/going-to-bangalore-for-a-job\/"/);
  assert.match(main, /src="\/thumb\/Q9DOOU5oHMk\.jpg"/);
  assert.match(main, /<span>HD<\/span><time datetime="PT3M56S">3:56<\/time>/);
});

test('one video has its chapters, its way to YouTube, and nothing that runs', () => {
  const next = { ...FIRST[0]!, slug: 'next-one', title: 'The next one', youtube: 'abcdefghijk' };
  const { main, data } = videoPage({ work: FIRST[0]!, draft: false }, [FIRST[0]!, next], DEFAULTS.video, none); // prettier-ignore
  assert.match(main, /data-youtube="Q9DOOU5oHMk"/);
  assert.equal(main.match(/data-start=/g)?.length, FIRST[0]!.chapters.length);
  assert.match(main, /Watch on YouTube/);
  assert.match(main, /sub_confirmation=1/);
  assert.match(main, /Watch next.*next-one/);
  const clips = (data![0] as { hasPart: { url: string }[] }).hasPart;
  assert.equal(clips[0]!.url, `${HOME}/videos/going-to-bangalore-for-a-job/?t=4`);
  const bad = videoPage({ work: evil, draft: false }, [], DEFAULTS.video, none).main;
  assert.doesNotMatch(bad, /<b>"|<script|<img src=x|javascript:|<i>/);
  assert.equal(clock(3723), '1:02:03');
});

test('the owner turns parts off: counts, comments, the ask', () => {
  const settings = settled('video', { counts: false, youtubeComments: false, subscribe: false });
  const work = { ...evil, counts: { views: 5000, likes: 1, comments: 1, at: '' } };
  const { main } = videoPage({ work, draft: false }, [], settings, none);
  assert.doesNotMatch(main, /5,000|What people said|Subscribe/);
});

test('the first one stays beside the console’s, until the console has the same one', async () => {
  const shell =
    '<html><head><title>A</title><meta name="description" content="b"><link rel="canonical" href="x"><meta name="robots" content="n"><meta property="og:title" content="A"><meta property="og:description" content="b"><meta property="og:url" content="x"><meta property="og:image" content="i"><meta property="og:image:width" content="1"><meta property="og:image:height" content="1"><meta property="og:image:alt" content="i"></head><body class="site"><main></main></body></html>';
  const env = (answers: Record<string, unknown>) => ({
    HOME,
    ASSETS: {
      fetch: async ({ url }: Request) =>
        url.endsWith('/shell/') ? new Response(shell) : new Response('lost', { status: 404 }),
    },
    WORKS: {
      fetch: async (address: string) => {
        const found = answers[address.split('/works/')[1]!];
        return found ? Response.json(found) : new Response('null', { status: 404 });
      },
    },
  });
  const ask = (path: string, answers = {}) => worker.fetch(new Request(HOME + path), env(answers));
  assert.equal((await ask('/videos/going-to-bangalore-for-a-job/')).status, 200);
  assert.equal((await ask('/videos/other/')).status, 404);
  const mine = { ...FIRST[0]!, slug: 'mine', title: 'Mine', updatedAt: '' };
  const answers = { video: { works: [mine] }, 'video/mine': { work: mine, draft: false } };
  const list = await (await ask('/videos/', answers)).text();
  assert.ok(list.includes('/videos/mine/'));
  assert.ok(!list.includes('/videos/going-to-bangalore'), 'never the same video twice');
  assert.equal((await ask('/videos/mine/', answers)).status, 200);
  const other = { ...mine, slug: 'other', title: 'Other', youtube: 'abcdefghijk' };
  const both = await (await ask('/videos/', { video: { works: [other] } })).text();
  assert.ok(both.includes('/videos/other/') && both.includes('/videos/going-to-bangalore'));
  const old = await ask('/videos/going-to-bangalore-for-a-job/', answers);
  assert.equal(old.status, 302);
  assert.equal(old.headers.get('location'), '/videos/mine/');
});

test('an advert stands only where its number is known, and only then Google is let in', () => {
  assert.equal(advert('article', none), '');
  assert.equal(advert('article', withAds, false), '');
  assert.equal(advert('article', settled('site', { ads: false, adUnits: units })), '');
  assert.match(advert('rectangle', withAds), /data-sw-ad="1234567890".* hidden>/);
  const page = (body: string) =>
    `<meta http-equiv="content-security-policy" content="default-src 'none'; img-src 'self'; script-src 'self'">${body}`;
  assert.equal(letIn(page('<p>')), page('<p>'));
  const open = letIn(page(advert('feed', withAds)));
  assert.match(open, /script-src 'self' https:\/\/\*\.googlesyndication\.com/);
  assert.match(open, /default-src 'none';/);
  assert.doesNotMatch(open, /unsafe/);
  const text = `<h2>a</h2>${'x'.repeat(1600)}<h2>b</h2>${'x'.repeat(1600)}`;
  assert.equal(inText(text, 'AD').indexOf('AD<h2>b'), text.indexOf('<h2>b'));
  assert.equal(inText('<h2>a</h2><h2>b</h2>', 'AD'), '<h2>a</h2><h2>b</h2>', 'not in a short one');
});

test('settings that do not fit are left out', () => {
  const odd = settled('site', {
    ads: 'no',
    adClient: '"><script>',
    adUnits: { display: '1" onload=x' },
    home: [{ id: 'travel', on: false }, { id: 'nope' }, { id: 'travel' }, null],
  });
  assert.equal(odd.ads, true);
  assert.equal(odd.adClient, DEFAULTS.site.adClient);
  assert.equal(odd.adUnits.display, '');
  assert.deepEqual(odd.home[0], { id: 'travel', on: false });
  assert.equal(odd.home.length, HOME_PARTS.length);
  assert.equal(settled('course', { shape: 'spiral' }).shape, 'grid');
  assert.deepEqual(
    ordered(FIRST, 'oldest').map(({ slug }) => slug),
    FIRST.map(({ slug }) => slug),
  );
});

test('the first page is in the owner’s order', () => {
  const html = `<!--parts-->${HOME_PARTS.map((id) => `<!--part:${id}--><i>${id}</i><!--/part-->`).join('')}<!--/parts-->`;
  const home = [{ id: 'projects' }, { id: 'videos', on: false }, { id: 'writing' }];
  const shown = arranged(html, settled('site', { home }));
  assert.match(shown, /^<i>projects<\/i><i>writing<\/i><i>courses/);
  assert.ok(!shown.includes('videos'));
  assert.equal(arranged(html, withAds).match(/data-sw-ad=/g)?.length, 3);
});

test('a picture of YouTube’s is passed on, and nothing else is', async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (address: string) => {
    asked.push(address);
    return address.includes('maxres')
      ? new Response(null, { status: 404 })
      : new Response('jpg', { headers: { 'content-type': 'image/jpeg' } });
  });
  const ask = (path: string, headers = {}) =>
    thumb(new Request(HOME + path, { headers }), new URL(HOME + path));
  assert.equal((await ask('/thumb/Q9DOOU5oHMk.jpg')).status, 200);
  assert.deepEqual(asked, [
    'https://i.ytimg.com/vi/Q9DOOU5oHMk/maxresdefault.jpg',
    'https://i.ytimg.com/vi/Q9DOOU5oHMk/hq720.jpg',
  ]);
  for (const path of ['/thumb/../x.jpg', '/thumb/short.jpg', '/thumb/Q9DOOU5oHMk.png'])
    assert.equal((await ask(path)).status, 404);
  assert.equal(
    (await ask('/thumb/Q9DOOU5oHMk.jpg', { 'sec-fetch-site': 'cross-site' })).status,
    404,
  );
  assert.equal(asked.length, 2);
});
