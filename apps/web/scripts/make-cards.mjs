/**
 * The picture a link shows when it is shared, one for each page in site.json: 1200 x 630, in the
 * look of public/og/default.png. Run by hand after a page's title changes, never by the build:
 *
 *   node scripts/make-cards.mjs      needs Chrome (CHROME_PATH, or the usual place on a Mac)
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = JSON.parse(await readFile(path.join(root, 'site.json'), 'utf8'));
const chrome =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
/** What each card says. The first page keeps the card it has. */
const SAYS = {
  '/about/': 'I build things, and write down how it went.',
  '/videos/': 'Going to Bangalore for a job, and what came next.',
  '/terms/': 'The rules, in plain words.',
  '/contact/': 'Write to me.',
  '/resume/': site.author.name,
  '/guestbook/': 'Say you were here.',
  '/feedback/': 'What is wrong, and what would be better?',
  '/support/': 'Ways to support, all of them free.',
  '/privacy/': 'What this site keeps about you.',
};
const mark = await readFile(path.join(root, 'public/favicon.svg'), 'utf8');
const card = (name, says) => `<!doctype html><meta charset="utf-8"><style>
body{margin:0;width:1200px;height:630px;box-sizing:border-box;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;background:#fff;color:#111112;font-family:ui-sans-serif,-apple-system,system-ui,sans-serif}
.mark{display:flex;align-items:center;gap:15px;font-size:37px;font-weight:700;letter-spacing:-.035em}
.tile{width:56px;height:56px}.tile svg{display:block}
h1{margin:0;max-width:1000px;font-size:96px;line-height:1.1;letter-spacing:-.035em}
p{margin:0;font-size:29px;color:#52535a}</style>
<div class="mark"><span class="tile">${mark}</span>swarnil</div><h1>${says}</h1><p>${name}, on ${site.name}</p>`;

const folder = await mkdtemp(path.join(tmpdir(), 'cards-'));
try {
  for (const page of site.pages) {
    const says = SAYS[page.path];
    if (!says) continue;
    const html = path.join(folder, 'card.html');
    await writeFile(html, card(page.name, says));
    await promisify(execFile)(chrome, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      `--user-data-dir=${path.join(folder, 'profile')}`,
      '--window-size=1200,630',
      `--screenshot=${path.join(root, 'public', page.card)}`,
      `file://${html}`,
    ]);
    console.log(`card  ${page.card}`);
  }
} finally {
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
