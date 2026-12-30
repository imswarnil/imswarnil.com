/**
 * The sign-up API on this computer, for "npm run dev" only. It runs the real rules
 * (infra/functions/newsletter/core.mjs) with a list in memory, and shows the latest email at
 * /api/dev/email/ instead of sending it: after a sign-up, the first one of the welcome journey.
 * Comments, likes and messages: dev-community.mjs. Nothing leaves the computer and nothing is kept.
 */
import { createHash } from 'node:crypto';
import { DEFAULT_JOURNEYS, WELCOME } from '../../../infra/functions/messages/defaults.mjs';
import { journeyEmail } from '../../../infra/functions/messages/email.mjs';
import { handle } from '../../../infra/functions/newsletter/core.mjs';
import { devCommunity, isCommunity } from './dev-community.mjs';

const people = new Map();
let lastEmail;

const store = {
  addSubscriber: async (item) => !people.has(item.id) && Boolean(people.set(item.id, item)),
  removeSubscriber: async (id, token) => people.get(id)?.token === token && people.delete(id),
  count: async () => true,
  addPush: async () => {},
  removePush: async () => {},
};

/**
 * Who is signed in. The login's own preview (its repo, port 4350) keeps the accounts and gives a
 * stand-in cookie that is only the address. It passes on what needs a person, as its Worker does.
 */
const whoIs = async ({ headers }) => {
  const token = /(?:^|;\s*)access=([^;]+)/.exec(headers.cookie ?? '')?.[1];
  if (!token) return null;
  const email = decodeURIComponent(token);
  const id = createHash('sha256')
    .update(email)
    .digest('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');
  return { who: { id, email }, cookies: [] };
};

const SITE = {
  authorName: 'Swarnil Singhai',
  siteName: 'imswarnil.com',
  contactAddress: 'contact@imswarnil.com',
};

/** The first welcome email, in the words the table starts with. Links are not counted here. */
const firstEmail = (id, site) => {
  const { subject, opening, lines, buttonText, buttonUrl } = DEFAULT_JOURNEYS.find(
    (journey) => journey.id === WELCOME,
  ).steps[0];
  return journeyEmail({
    subject,
    opening,
    lines,
    button: buttonText ? { text: buttonText, url: new URL(buttonUrl, site).href } : null,
    leave: `${site}/api/v1/unsubscribe/?id=${id}&t=${people.get(id)?.token}`,
    site,
    settings: SITE,
  }).html;
};

export const devApi = () => ({
  name: 'dev-api',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      const url = new URL(request.originalUrl ?? request.url, `http://${request.headers.host}`);
      if (!url.pathname.startsWith('/api/')) return next();
      if (url.pathname.startsWith('/api/dev/email')) {
        response.setHeader('content-type', 'text/html; charset=utf-8');
        return response.end(lastEmail ?? 'No email yet. Type an address into the form first.');
      }
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const asked = {
          method: request.method,
          path: url.pathname,
          query: url.searchParams,
          headers: request.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        };
        const log = (event) => console.log(`[dev-api] ${event}`);
        if (isCommunity(url.pathname)) {
          const answer = await devCommunity(asked, {
            whoIs,
            origin: url.origin,
            log,
            send: async (message) => {
              lastEmail = message.html;
            },
          });
          response.writeHead(answer.status, { ...answer.headers, 'set-cookie': answer.cookies });
          return response.end(answer.body);
        }
        const answer = await handle(asked, {
          store,
          journeys: {
            start: async (id) => {
              lastEmail = firstEmail(id, url.origin);
            },
          },
          settings: {
            ...SITE,
            siteAddress: url.origin,
            welcomeCapPerDay: 100,
            pushCapPerDay: 100,
            pushEnabled: true,
          },
          now: () => new Date(),
          log,
        });
        response.writeHead(answer.status, answer.headers);
        return response.end(answer.body);
      } catch (error) {
        return next(error);
      }
    });
  },
});
