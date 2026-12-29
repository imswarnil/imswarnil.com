/**
 * The sign-up API on this computer, for "npm run dev" only. It runs the real rules
 * (infra/functions/newsletter/core.mjs) with a list in memory, and shows the welcome email at
 * /api/dev/email/ instead of sending it. Nothing leaves the computer and nothing is kept.
 */
import { AccountError, handle as handleAccounts } from '../../../infra/functions/accounts/core.mjs';
import { handle } from '../../../infra/functions/newsletter/core.mjs';

const people = new Map();
let lastEmail;

const store = {
  addSubscriber: async (item) => !people.has(item.id) && Boolean(people.set(item.id, item)),
  markWelcomed: async () => {},
  removeSubscriber: async (id, token) => people.get(id)?.token === token && people.delete(id),
  count: async () => true,
  addPush: async () => {},
  removePush: async () => {},
};

/**
 * Accounts in memory: every code is 123456, and every account is an admin, so that the panel can
 * be tried. This file is loaded by the dev server only and is never part of a build.
 */
const accounts = new Map();
const CODE = '123456';
const fail = (reason) => {
  throw new AccountError(reason);
};
const checkCode = (code) => code === CODE || fail('code');
const users = {
  signUp: async (email, password) => {
    if (password.length < 12) fail('password');
    if (!accounts.has(email)) accounts.set(email, { password, confirmed: false, app: false });
    console.log(`[dev-api] the code for every account is ${CODE}`);
  },
  confirm: async (email, code) => {
    checkCode(code);
    if (accounts.has(email)) accounts.get(email).confirmed = true;
  },
  resend: async () => {},
  logIn: async (email, password) => {
    const account = accounts.get(email);
    if (account?.password !== password) fail('wrong');
    if (!account.confirmed) fail('unconfirmed');
    const token = encodeURIComponent(email);
    return account.app ? { session: token } : { access: token, refresh: token };
  },
  logInCode: async (email, session, code) => {
    checkCode(code);
    if (session !== encodeURIComponent(email)) fail('wrong');
    return { access: session, refresh: session };
  },
  renew: async (token) => ({ access: token }),
  check: async (token) => {
    const email = decodeURIComponent(token);
    const account = accounts.get(email);
    return account ? { email, groups: ['admin'], secondStep: account.app } : null;
  },
  logOut: async () => {},
  forgot: async () => {},
  reset: async (email, code, password) => {
    checkCode(code);
    if (accounts.has(email)) accounts.get(email).password = password;
  },
  startSecondStep: async () => 'ONLY FOR TRYING, THE CODE IS 123456',
  finishSecondStep: async (token, code) => {
    checkCode(code);
    accounts.get(decodeURIComponent(token)).app = true;
  },
};
const list = {
  list: async () => ({
    people: [...people.values()].map(({ id, email, createdAt }) => ({
      id,
      email,
      createdAt,
      welcomed: true,
    })),
  }),
  remove: async (id) => void people.delete(id),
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
        if (/^\/api\/v1\/(auth|admin)\//.test(url.pathname)) {
          const answer = await handleAccounts(asked, {
            users,
            people: list,
            settings: { secureCookies: false },
            log,
          });
          response.writeHead(answer.status, { ...answer.headers, 'set-cookie': answer.cookies });
          return response.end(answer.body);
        }
        const answer = await handle(asked, {
          store,
          mail: {
            send: async (message) => {
              lastEmail = message.html;
            },
          },
          settings: {
            authorName: 'Swarnil Singhai',
            siteName: 'imswarnil.com',
            contactAddress: 'contact@imswarnil.com',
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
