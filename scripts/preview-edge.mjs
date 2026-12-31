/**
 * The built site on this computer, by way of the Worker, the way Cloudflare serves it:
 *   npm run build && node scripts/preview-edge.mjs [port]      http://localhost:4770
 * Courses, projects and videos are the live ones, read only. WORKS_FROM names another console, like
 * http://localhost:4740, and SAMPLE a module whose default export answers some paths itself.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import worker from '../edge/worker.js';

const port = Number(process.argv[2] ?? 4770);
const home = `http://localhost:${port}`;
const dist = path.join(import.meta.dirname, '..', 'apps', 'web', 'dist');
const from = process.env.WORKS_FROM ?? 'https://library.imswarnil.com';
const sample = process.env.SAMPLE
  ? (await import(pathToFileURL(path.resolve(process.env.SAMPLE)).href)).default
  : {};
/** @type {Record<string, string>} */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml',
};
/** @param {Request} request */
async function file(request) {
  let { pathname } = new URL(request.url);
  if (pathname.endsWith('/')) pathname += 'index.html';
  const full = path.join(dist, path.normalize(decodeURIComponent(pathname)));
  const type = TYPES[path.extname(full)] ?? 'application/octet-stream';
  const found = full.startsWith(dist) ? await readFile(full).catch(() => null) : null;
  if (found) return new Response(new Uint8Array(found), { headers: { 'content-type': type } });
  const lost = await readFile(path.join(dist, '404.html'));
  return new Response(new Uint8Array(lost), {
    status: 404,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}
const env = {
  HOME: home,
  ASSETS: { fetch: file },
  WORKS: {
    /** @param {string} address */
    fetch: async (address) => {
      const { pathname, search } = new URL(address);
      const own = sample[pathname.replace('/works/', '')];
      return own ? Response.json(own) : fetch(from + pathname + search);
    },
  },
};

createServer(async (request, response) => {
  const answer = await worker
    .fetch(new Request(home + request.url, { method: request.method ?? 'GET' }), env, {
      waitUntil: () => {},
    })
    .catch((error) => {
      console.error(error);
      return new Response('The Worker broke.', { status: 500 });
    });
  // The policy names the real login; its cookies and its https have no place here.
  response.writeHead(answer.status, Object.fromEntries(answer.headers));
  response.end(Buffer.from(await answer.arrayBuffer()));
}).listen(port, () => console.log(`${home}  (${from})`));
