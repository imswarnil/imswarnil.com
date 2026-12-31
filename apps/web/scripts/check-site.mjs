#!/usr/bin/env node
/**
 * Checks the built site in dist/ against the standards in docs/brief.md section 11.
 * Run after `astro build`, with the same settings (astro.config.mjs). Exit 1 on any problem.
 *
 *   node scripts/check-site.mjs [folder]      default folder: dist
 *
 * Every page:  one h1, title, description, canonical address, robots, social tags, JSON-LD that
 *              parses, a trail that says the same as its JSON-LD, a Content-Security-Policy, no inline script, no inline handlers or styles,
 *              no request to another site, images with alt text and sizes, and the weight budgets
 *              (JavaScript <= 30 KB, page total <= 500 KB, compressed).
 * Content pages ("pages" in site.json): the title, description and card written there, a Markdown
 *              copy that is linked and there, and a place in /llms.txt and in the sitemap.
 * Whole site:  404 page, robots.txt and sitemap right for the stage, security.txt valid, all
 *              scripts together within the budget (some are fetched only when they are needed).
 *
 * HTML validity and accessibility rules run after this in html-validate; links in linkinator;
 * speed in Lighthouse.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { DomUtils, parseDocument } from 'htmlparser2';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Another folder can be named as the first argument (used to test this script itself).
const dist = path.resolve(process.argv[2] ?? path.join(root, 'dist'));
const site = JSON.parse(fs.readFileSync(path.join(root, 'site.json'), 'utf8'));
const stage = process.env.SITE_STAGE ?? 'dev';
const signupEndpoint = process.env.SIGNUP_ENDPOINT || undefined;
const communityEndpoint = process.env.COMMUNITY_ENDPOINT || undefined;
const loginAddress =
  process.env.LOGIN_QUIET === 'true' ? undefined : process.env.LOGIN_ADDRESS || undefined;
const loginOrigin = loginAddress && new URL(loginAddress).origin;
const gtmId = process.env.GTM_ID || undefined;
/** Content pages, by the file they are built as. */
const CONTENT = new Map(site.pages.map((page) => [`${page.path.slice(1)}index.html`, page]));
const markdownOf = (page) => (page.path === '/' ? '/index.md' : `${page.path.slice(0, -1)}.md`);

const BUDGET = { jsBytes: 30 * 1024, totalBytes: 500 * 1024, barBytes: 12 * 1024 };
/** The bar for other sites, which no page here loads, and the page that tries it out. */
const BAR = 'nav/v1.js';
const BAR_DEMO = 'nav/demo/index.html';
const TEXT_TYPES = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.xml', '.txt']);
/** Pages that are never indexed, on any stage. */
const NEVER_INDEXED = new Set([
  // Coming soon: a page with nothing on it yet has no place in search results.
  ...site.sections.map(({ slug }) => `${slug}/index.html`),
  '404.html',
  // Filled in by the Worker, which also says there whether the page may be found.
  'shell/index.html',
  'subscribed/index.html',
  'unsubscribed/index.html',
  'signup-problem/index.html',
]);

const problems = [];
const problem = (where, message) => problems.push({ where, message });

if (!fs.existsSync(dist)) {
  console.error('check-site: there is no dist/ folder. Run the build first.');
  process.exit(1);
}
if (stage !== 'dev' && stage !== 'prod') {
  console.error(`check-site: SITE_STAGE must be "dev" or "prod", not "${stage}".`);
  process.exit(1);
}

// ---- helpers ------------------------------------------------------------------------------

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

/** Size as a visitor downloads it: Brotli for text, as stored for images and fonts. */
function transferSize(file) {
  const bytes = fs.readFileSync(file);
  return TEXT_TYPES.has(path.extname(file)) ? brotliCompressSync(bytes).length : bytes.length;
}

/** dist file for a path on this site, or undefined when there is none. */
function fileFor(pathname) {
  const clean = decodeURIComponent(pathname);
  const file = path.join(dist, clean.endsWith('/') ? `${clean}index.html` : clean);
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : undefined;
}

/** The address a page must call canonical. */
function expectedCanonical(relative) {
  if (relative === 'index.html') return `${site.origin}/`;
  if (relative.endsWith('/index.html'))
    return `${site.origin}/${relative.slice(0, -'index.html'.length)}`;
  return `${site.origin}/${relative.replace(/\.html$/, '')}/`;
}

const text = (node) => DomUtils.textContent(node).replace(/\s+/g, ' ').trim();
const all = (doc, name) => DomUtils.getElementsByTagName(name, doc, true);
const meta = (doc, key, value) =>
  all(doc, 'meta').filter((m) => (m.attribs[key] ?? '').toLowerCase() === value);

// ---- one page -----------------------------------------------------------------------------

const seenTitles = new Map();
const seenDescriptions = new Map();
const weights = [];

function checkPage(file) {
  const relative = path.relative(dist, file).split(path.sep).join('/');
  const say = (message) => problem(relative, message);
  const doc = parseDocument(fs.readFileSync(file, 'utf8'));
  const pageUrl = new URL(`/${relative}`, site.origin);
  const neverIndexed = NEVER_INDEXED.has(relative);

  // -- basics
  const html = all(doc, 'html')[0];
  if (!html?.attribs.lang) say('<html> has no lang attribute');

  const titles = all(doc, 'title').filter((t) => t.parent?.name === 'head');
  const title = titles.length === 1 ? text(titles[0]) : '';
  if (titles.length !== 1) say(`expected one <title>, found ${titles.length}`);
  else if (title.length < 10 || title.length > 65)
    say(`title is ${title.length} characters (10 to 65)`);
  if (title) {
    if (seenTitles.has(title)) say(`same title as ${seenTitles.get(title)}`);
    seenTitles.set(title, relative);
  }

  const descriptions = meta(doc, 'name', 'description');
  const description = descriptions[0]?.attribs.content?.trim() ?? '';
  if (descriptions.length !== 1) say(`expected one meta description, found ${descriptions.length}`);
  else if (description.length < 40 || description.length > 160)
    say(`description is ${description.length} characters (40 to 160)`);
  if (description) {
    if (seenDescriptions.has(description))
      say(`same description as ${seenDescriptions.get(description)}`);
    seenDescriptions.set(description, relative);
  }

  const h1s = all(doc, 'h1');
  if (h1s.length !== 1) say(`expected one <h1>, found ${h1s.length}`);
  else if (!text(h1s[0])) say('<h1> is empty');

  // -- canonical address: https, no www, lower case, trailing slash
  const canonicals = all(doc, 'link').filter((l) => l.attribs.rel === 'canonical');
  const canonical = canonicals[0]?.attribs.href ?? '';
  if (canonicals.length !== 1) say(`expected one canonical link, found ${canonicals.length}`);
  else if (canonical !== expectedCanonical(relative))
    say(`canonical is "${canonical}", expected "${expectedCanonical(relative)}"`);
  if (canonical && (canonical !== canonical.toLowerCase() || !canonical.endsWith('/')))
    say('canonical must be lower case and end with a slash');

  // -- robots
  const robots = (meta(doc, 'name', 'robots')[0]?.attribs.content ?? '').toLowerCase();
  const noindex = robots.includes('noindex');
  if (!robots) say('no robots meta tag');
  if (stage === 'dev' && !noindex) say('dev stage: every page must be noindex');
  if (stage === 'prod' && neverIndexed && !noindex) say('this page must always be noindex');
  if (stage === 'prod' && !neverIndexed && noindex) say('prod stage: this page must be indexable');

  // -- a content page says what site.json says, and has its Markdown copy
  const content = CONTENT.get(relative);
  if (!neverIndexed && !content) say('not in "pages" in site.json: no sitemap, no Markdown copy');
  if (content) {
    if (title !== content.title) say('title differs from site.json');
    if (description !== content.description) say('description differs from site.json');
    if (meta(doc, 'property', 'og:image')[0]?.attribs.content !== `${site.origin}${content.card}`)
      say(`og:image is not its own card, ${content.card}`);
    const copy = all(doc, 'link').find(
      (l) => l.attribs.rel === 'alternate' && l.attribs.type === 'text/markdown',
    )?.attribs.href;
    if (copy !== markdownOf(content)) say(`no link to its Markdown copy, ${markdownOf(content)}`);
    const written = fileFor(markdownOf(content));
    const words = written ? fs.readFileSync(written, 'utf8') : '';
    if (!words.startsWith(`# ${h1s[0] ? text(h1s[0]) : ''}\n`))
      say('its Markdown copy is missing or does not start with its title');
    if (/<\/?[a-z]+[\s>]/i.test(words)) say('its Markdown copy has HTML in it');
  }

  // -- the layers of the design system, named in its order before any of them is filled
  const css = all(doc, 'style')
    .map((style) => text(style))
    .join('');
  const firstLayer = /@layer ([^{;]+)/.exec(css)?.[1];
  if (!firstLayer?.startsWith('sw.tokens')) say(`the first layer named is "${firstLayer}"`);

  // -- social tags
  for (const property of ['og:title', 'og:description', 'og:type', 'og:url', 'og:image']) {
    if (meta(doc, 'property', property).length !== 1) say(`expected one ${property} tag`);
  }
  if (meta(doc, 'name', 'twitter:card').length !== 1) say('expected one twitter:card tag');
  const ogUrl = meta(doc, 'property', 'og:url')[0]?.attribs.content;
  if (ogUrl && ogUrl !== canonical) say('og:url differs from the canonical address');
  const ogImage = meta(doc, 'property', 'og:image')[0]?.attribs.content;
  if (ogImage) {
    const image = URL.canParse(ogImage) ? new URL(ogImage) : undefined;
    if (!image || image.origin !== site.origin) say('og:image must be a full address on this site');
    else if (!fileFor(image.pathname)) say(`og:image file is missing: ${image.pathname}`);
  }

  // -- Content-Security-Policy
  const csp = meta(doc, 'http-equiv', 'content-security-policy')[0]?.attribs.content ?? '';
  if (!csp) say('no Content-Security-Policy');
  if (csp && !csp.includes("default-src 'none'")) say("CSP must start from default-src 'none'");
  for (const unsafe of ["'unsafe-inline'", "'unsafe-eval'"]) {
    if (csp.includes(unsafe)) say(`CSP must not contain ${unsafe}`);
  }
  // Google may be talked to only by a page that asks first, and nothing of it is in the page itself.
  const asks = DomUtils.findOne((e) => 'data-counting' in e.attribs, doc.children, true);
  if (/google/.test(csp) !== Boolean(asks)) say('CSP names Google, and the page does not ask');
  if (asks && (!gtmId || asks.attribs['data-counting'] !== gtmId || !('hidden' in asks.attribs)))
    say('the question about counting visits is not the one GTM_ID asks for');

  // -- scripts and structured data
  const requests = []; // { url, kind }
  const ldTypes = new Set();
  let ldTrail;
  for (const script of all(doc, 'script')) {
    const type = (script.attribs.type ?? '').toLowerCase();
    if (type === 'application/ld+json') {
      try {
        const data = JSON.parse(DomUtils.textContent(script));
        if (data['@context'] !== 'https://schema.org') say('JSON-LD has no schema.org @context');
        for (const item of data['@graph'] ?? [data]) {
          ldTypes.add(item['@type']);
          if (item['@type'] === 'BreadcrumbList')
            ldTrail = item.itemListElement.map(({ name }) => name).join(' > ');
        }
      } catch (error) {
        say(`JSON-LD does not parse: ${error.message}`);
      }
    } else if (script.attribs.src) {
      requests.push({ url: script.attribs.src, kind: 'js' });
    } else {
      say('inline <script> found: scripts must be files, so the CSP can stay strict');
    }
  }
  if (!neverIndexed && ldTypes.size === 0) say('no JSON-LD structured data');
  if (relative === 'index.html') {
    for (const type of ['Person', 'WebSite', 'WebPage']) {
      if (!ldTypes.has(type)) say(`front page JSON-LD has no ${type}`);
    }
  }

  // -- the trail over the title, and the same trail for a search engine
  const crumbs = all(doc, 'nav').find((nav) => (nav.attribs.class ?? '').includes('sw-crumbs'));
  const trail =
    crumbs &&
    all(crumbs.children, 'li')
      .map((li) => text(li))
      .join(' > ');
  if (trail !== ldTrail) say(`the trail says "${trail}" and its JSON-LD "${ldTrail}"`);
  if (content && relative !== 'index.html' && !trail) say('no trail over the title');

  // -- a visible, machine-readable date on real pages
  if (
    !neverIndexed &&
    !all(doc, 'time').some((t) => /^\d{4}-\d{2}-\d{2}/.test(t.attribs.datetime ?? ''))
  )
    say('no <time datetime="..."> showing when the page last changed');

  // -- attributes that a strict CSP forbids
  for (const element of DomUtils.findAll(() => true, doc.children)) {
    for (const [name, value] of Object.entries(element.attribs ?? {})) {
      if (name.startsWith('on')) say(`inline event handler: <${element.name} ${name}>`);
      if (name === 'style') say(`inline style attribute on <${element.name}>`);
      if (/^\s*javascript:/i.test(value)) say(`javascript: address on <${element.name}>`);
    }
  }

  // -- everything the browser fetches to show this page
  for (const link of all(doc, 'link')) {
    const rel = (link.attribs.rel ?? '').toLowerCase().split(/\s+/);
    const fetched = [
      'stylesheet',
      'icon',
      'preload',
      'modulepreload',
      'manifest',
      'apple-touch-icon',
    ];
    if (rel.some((r) => fetched.includes(r)) && link.attribs.href) {
      const isScript = rel.includes('modulepreload') || link.attribs.as === 'script';
      requests.push({ url: link.attribs.href, kind: isScript ? 'js' : 'other' });
    }
    if (
      rel.some((r) => ['preconnect', 'dns-prefetch', 'prefetch', 'prerender'].includes(r)) &&
      link.attribs.href
    )
      requests.push({ url: link.attribs.href, kind: 'hint' });
  }
  for (const img of all(doc, 'img')) {
    if (img.attribs.alt === undefined) say('<img> without alt text');
    if (!img.attribs.width || !img.attribs.height) say('<img> without width and height');
    if (img.attribs.src) requests.push({ url: img.attribs.src, kind: 'other' });
  }
  for (const name of ['img', 'source']) {
    for (const element of all(doc, name)) {
      for (const candidate of (element.attribs.srcset ?? '').split(',')) {
        const url = candidate.trim().split(/\s+/)[0];
        if (url) requests.push({ url, kind: 'srcset' });
      }
    }
  }
  for (const [name, attribute] of [
    ['iframe', 'src'],
    ['embed', 'src'],
    ['object', 'data'],
    ['video', 'poster'],
    ['video', 'src'],
    ['audio', 'src'],
    ['source', 'src'],
    ['track', 'src'],
  ]) {
    for (const element of all(doc, name)) {
      if (element.attribs[attribute])
        requests.push({ url: element.attribs[attribute], kind: 'media' });
    }
  }
  for (const style of all(doc, 'style')) {
    for (const match of DomUtils.textContent(style).matchAll(
      /url\(\s*['"]?([^'")]+)['"]?\s*\)|@import\s+['"]([^'"]+)['"]/g,
    )) {
      const url = match[1] ?? match[2];
      if (!url.startsWith('data:')) requests.push({ url, kind: 'other' });
    }
  }

  let jsBytes = 0;
  let totalBytes = transferSize(file);
  const counted = new Set();
  for (const { url, kind } of requests) {
    const resolved = new URL(url, pageUrl);
    if (resolved.origin !== site.origin) {
      say(`request to another site: ${resolved.origin}`);
      continue;
    }
    // Hints, alternative image sizes and media files are not part of the first-load weight.
    if (kind === 'hint' || kind === 'srcset' || kind === 'media') continue;
    // Pictures of YouTube's come by way of the Worker (edge/videos.js): there is no file here.
    if (resolved.pathname.startsWith('/thumb/')) continue;
    const target = fileFor(resolved.pathname);
    if (!target) {
      say(`file is missing: ${resolved.pathname}`);
      continue;
    }
    if (counted.has(target)) continue;
    counted.add(target);
    const size = transferSize(target);
    totalBytes += size;
    if (kind === 'js') jsBytes += size;
  }
  if (jsBytes > BUDGET.jsBytes) say(`JavaScript is ${kb(jsBytes)}, over the 30 KB budget`);
  if (totalBytes > BUDGET.totalBytes) say(`page weighs ${kb(totalBytes)}, over the 500 KB budget`);
  weights.push({ page: relative, js: kb(jsBytes), total: kb(totalBytes) });

  // -- links to other sites use https (the link check never calls another site, so it relies on this)
  for (const a of all(doc, 'a')) {
    if (/^http:\/\//i.test(a.attribs.href ?? '')) say(`link without https: ${a.attribs.href}`);
  }

  // -- forms
  const forms = all(doc, 'form');
  for (const form of forms) {
    // A comment goes to the login's host, where the session is. Everything else stays here.
    const written = form.attribs.action ?? '';
    const toLogin = loginOrigin && written.startsWith(`${loginOrigin}/api/v1/community/comments/`);
    const action = toLogin ? written.slice(loginOrigin.length) : written;
    if (toLogin && !csp.includes(`form-action 'self' ${loginOrigin}`))
      say('CSP must let the form go to the login');
    if ((form.attribs.method ?? '').toLowerCase() !== 'post') say('form must use method="post"');
    if (!action.startsWith('/') || action.startsWith('//'))
      say('form must post to a path on this site');
    const isCommunity = action.startsWith('/api/v1/community/');
    if (isCommunity ? !communityEndpoint : !signupEndpoint)
      say(
        `a form was built although ${isCommunity ? 'COMMUNITY' : 'SIGNUP'}_ENDPOINT is not set: ${action}`,
      );
    if (isCommunity) {
      const names = [...all(form, 'input'), ...all(form, 'textarea')].map((f) => f.attribs.name);
      if (!names.includes('website')) say(`no hidden "website" field: ${action}`);
      if (names.includes('page')) {
        const key = all(form, 'input').find((f) => f.attribs.name === 'page')?.attribs.value;
        if (`${key === 'home' ? '' : `${key}/`}index.html` !== relative)
          say(`the form says it is on the page "${key}"`);
      }
    }
    if (!csp.includes("form-action 'self'"))
      say("CSP must say form-action 'self' when there is a form");
    if (!all(doc, 'a').some((a) => a.attribs.href === '/privacy/'))
      say('a page with a form must link to /privacy/');
  }
  // The policy is one for the whole site: forms are allowed everywhere or nowhere.
  if (!signupEndpoint && !communityEndpoint && csp && !csp.includes("form-action 'none'"))
    say("CSP must say form-action 'none' while the site has no form");
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

// ---- whole site ---------------------------------------------------------------------------

function checkSite(files) {
  const has = (relative) => fs.existsSync(path.join(dist, relative));
  const read = (relative) => fs.readFileSync(path.join(dist, relative), 'utf8');

  if (!has('index.html')) problem('site', 'no front page');
  if (!has('404.html')) problem('site', 'no 404.html');

  // robots.txt
  if (!has('robots.txt')) {
    problem('robots.txt', 'missing');
  } else {
    const robots = read('robots.txt');
    const blocksAll = /^Disallow: \/\n/m.test(robots.split('\n\n')[0]);
    // A page's noindex only works when a crawler may read the page.
    if (blocksAll) problem('robots.txt', 'must not block the pages that say noindex');
    if (stage === 'dev') {
      for (const rule of ['Disallow: /*.md$', 'Disallow: /llms.txt'])
        if (!robots.includes(rule))
          problem('robots.txt', `dev stage must say "${rule}": those files cannot say noindex`);
      if (/^Sitemap:/m.test(robots)) problem('robots.txt', 'dev stage must not name a sitemap');
    } else {
      if (!robots.includes(`Sitemap: ${site.origin}/sitemap-index.xml`))
        problem('robots.txt', 'prod stage must name the sitemap');
      for (const { choice, agents } of Object.values(site.aiCrawlers)) {
        const group = robots.split('\n\n').find((g) => g.includes(`User-agent: ${agents[0]}\n`));
        const rule = choice === 'allow' ? '\nAllow: /' : '\nDisallow: /\n';
        for (const agent of agents)
          if (!group?.includes(`User-agent: ${agent}\n`) || !`${group}\n`.includes(rule))
            problem('robots.txt', `no "${choice}" rule for the AI crawler ${agent}`);
      }
    }
  }

  // sitemap
  const sitemaps = files.filter((f) => /sitemap.*\.xml$/.test(path.basename(f)));
  if (stage === 'dev' && sitemaps.length > 0)
    problem('sitemap', 'dev stage must not have a sitemap');
  if (stage === 'prod') {
    if (!has('sitemap-index.xml')) {
      problem('sitemap', 'prod stage has no sitemap-index.xml');
    } else {
      const urls = sitemaps
        .filter((f) => path.basename(f) !== 'sitemap-index.xml')
        .flatMap((f) =>
          [...fs.readFileSync(f, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]),
        );
      const wanted = site.pages.map(({ path: where }) => new URL(where, site.origin).href);
      for (const url of wanted) if (!urls.includes(url)) problem('sitemap', `not in it: ${url}`);
      for (const url of urls)
        if (!wanted.includes(url)) problem('sitemap', `not a content page: ${url}`);
      for (const url of urls) {
        if (url.includes('/404')) problem('sitemap', 'the 404 page is in the sitemap');
        if (!url.startsWith(`${site.origin}/`) || !url.endsWith('/'))
          problem('sitemap', `not a canonical address: ${url}`);
      }
    }
  }

  // llms.txt
  if (!has('llms.txt')) problem('llms.txt', 'missing');
  else {
    const llms = read('llms.txt');
    if (!llms.startsWith(`# ${site.name}\n`)) problem('llms.txt', 'must start with the name');
    for (const page of site.pages)
      if (!llms.includes(`(${site.origin}${markdownOf(page)})`))
        problem('llms.txt', `no link to ${markdownOf(page)}`);
  }

  // every script there is, also the ones a page only asks for later
  const bar = path.join(dist, BAR);
  if (!has(BAR)) problem(BAR, 'missing');
  else if (transferSize(bar) > BUDGET.barBytes)
    problem(BAR, `is ${kb(transferSize(bar))}, over its 12 KB budget`);
  if (!/name="robots" content="noindex/.test(has(BAR_DEMO) ? read(BAR_DEMO) : ''))
    problem(BAR_DEMO, 'must be there and say noindex');
  if (
    !/^google\.com, pub-\d{16}, DIRECT, f08c47fec0942fa0\n$/.test(
      has('ads.txt') ? read('ads.txt') : '',
    )
  )
    problem('ads.txt', 'must hold the one line for Google');
  const scripts = files.filter(
    (f) => f.endsWith('.js') && path.basename(f) !== 'sw.js' && f !== bar,
  );
  // The question is hidden until its script shows it: without the script nobody is ever asked.
  const counts = scripts.some((f) => fs.readFileSync(f, 'utf8').includes('gtm.js'));
  const reached = scripts.some((f) => /import\([^)]*counting/.test(fs.readFileSync(f, 'utf8')));
  if (gtmId && !(counts && reached)) problem('scripts', 'nothing asks about counting visits');
  const together = scripts.reduce((sum, f) => sum + transferSize(f), 0);
  if (together > BUDGET.jsBytes)
    problem('scripts', `all together ${kb(together)}, over the 30 KB budget`);

  // security.txt (RFC 9116)
  const securityTxt = '.well-known/security.txt';
  if (!has(securityTxt)) {
    problem(securityTxt, 'missing');
  } else {
    const fields = Object.fromEntries(
      read(securityTxt)
        .split('\n')
        .filter((line) => line.includes(': '))
        .map((line) => [line.slice(0, line.indexOf(': ')), line.slice(line.indexOf(': ') + 2)]),
    );
    if (!/^(https:\/\/|mailto:)\S+$/.test(fields.Contact ?? ''))
      problem(securityTxt, 'Contact must be an https: or mailto: address');
    const expires = Date.parse(fields.Expires ?? '');
    const days = (expires - Date.now()) / 86_400_000;
    if (Number.isNaN(expires)) problem(securityTxt, 'Expires is missing or not a date');
    else if (days < 30)
      problem(securityTxt, `Expires in ${Math.floor(days)} days: rebuild to renew it`);
    else if (days > 366) problem(securityTxt, 'Expires must be less than a year ahead');
  }
}

// ---- run ----------------------------------------------------------------------------------

const files = walk(dist);
const pages = files.filter((f) => f.endsWith('.html') && f !== path.join(dist, BAR_DEMO)).sort();
pages.forEach(checkPage);
checkSite(files);

console.log(
  `check-site: stage ${stage}, ${pages.length} page(s), sign-up form ${signupEndpoint ? 'on' : 'off'}, community ${communityEndpoint ? 'on' : 'off'}`,
);
console.table(weights);
if (problems.length > 0) {
  console.error(`check-site: ${problems.length} problem(s)`);
  for (const { where, message } of problems) console.error(`  ${where}: ${message}`);
  process.exit(1);
}
console.log('check-site: all checks pass');
