// imswarnil.com: static output, no JavaScript shipped unless a page needs it.
//
// Seven settings come from the environment, and all are validated here and in the env schema:
//   SITE_STAGE        dev (default) or prod. dev is never indexed: noindex on every page,
//                     which robots.txt lets a crawler read, and no sitemap. A forgotten variable gives the safe result.
//   SIGNUP_ENDPOINT   same-origin path of the newsletter sign-up API, e.g. /api/v1/subscribe/.
//                     Unset (today): the page has no form. It is set only once the API exists.
//   COMMUNITY_ENDPOINT  same-origin path of the community API, /api/v1/community/. It carries
//                     comments, the guestbook, likes, feedback and contact messages. Unset: each
//                     of those says that it is not switched on, and gives the email address.
//   LOGIN_ADDRESS     where signing in happens, like https://imswarnil.com/login: a project of its own.
//                     Unset: no "Sign in", and nobody can comment.
//   LOGIN_QUIET       true while not everybody can get an account yet: the bar has the way in, and
//                     no other part of the site invites anybody.
//   GTM_ID            a Google Tag Manager container. Unset: nothing about it is on any page. Set:
//                     visitors are asked, and nothing of Google's is fetched before a yes.
//   PUSH_PUBLIC_KEY   the public half of the notifications key pair. Unset: no such button.
import sitemap from '@astrojs/sitemap';
import { defineConfig, envField } from 'astro/config';
import { markdownCopies, markdownDev } from './scripts/markdown.mjs';
import site from './site.json' with { type: 'json' };

const stage = process.env.SITE_STAGE ?? 'dev';
if (stage !== 'dev' && stage !== 'prod') {
  throw new Error(`SITE_STAGE must be "dev" or "prod", not "${stage}".`);
}
const signupEndpoint = process.env.SIGNUP_ENDPOINT || undefined;
if (signupEndpoint !== undefined && !/^\/[a-z0-9/-]*\/$/.test(signupEndpoint)) {
  throw new Error('SIGNUP_ENDPOINT must be a path on this site, like /api/v1/subscribe/.');
}

const communityEndpoint = process.env.COMMUNITY_ENDPOINT || undefined;
if (communityEndpoint !== undefined && !/^\/[a-z0-9/-]*\/$/.test(communityEndpoint)) {
  throw new Error('COMMUNITY_ENDPOINT must be a path on this site, like /api/v1/community/.');
}

const loginAddress = process.env.LOGIN_ADDRESS || undefined;
if (
  loginAddress !== undefined &&
  !/^(https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+|http:\/\/localhost:\d+)\/login$/.test(loginAddress)
) {
  throw new Error('LOGIN_ADDRESS must be the login page, like https://x.com/login.');
}

const gtmId = process.env.GTM_ID || undefined;
if (gtmId !== undefined && !/^GTM-[A-Z0-9]{4,12}$/.test(gtmId)) {
  throw new Error('GTM_ID must be a container, like GTM-ABC1234.');
}

const pushPublicKey = process.env.PUSH_PUBLIC_KEY || undefined;
if (pushPublicKey !== undefined && !/^B[A-Za-z0-9_-]{86}$/.test(pushPublicKey)) {
  throw new Error('PUSH_PUBLIC_KEY must be a P-256 public key: 87 base64url characters.');
}

// "npm run dev" answers the form itself, and has a key of its own so the button can be tried.
const isDevServer = process.argv.includes('dev');
const devPlugins = [markdownDev()];
if (isDevServer) {
  const { devApi } = await import('./scripts/dev-api.mjs');
  const { generateVapidKeys } = await import('../../infra/functions/newsletter/webpush.mjs');
  devPlugins.push(devApi());
  process.env.PUSH_PUBLIC_KEY ??= generateVapidKeys().publicKey;
  // The login's own preview: "npm run dev" in its repo.
  process.env.LOGIN_ADDRESS ??= 'http://localhost:4350/login';
}

/** On this computer the login has a port of its own; everywhere else this is the site itself. */
const loginOrigin = process.env.LOGIN_ADDRESS && new URL(process.env.LOGIN_ADDRESS).origin;

/** Pages that are never in search results are never in the sitemap: only site.json's "pages" are. */
const IN_SITEMAP = new Map(
  site.pages.map(({ path, modified }) => [new URL(path, site.origin).href, modified]),
);

export default defineConfig({
  vite: {
    plugins: devPlugins,
    // On the dev server the API answers for itself which other site may read it.
    server: { cors: false },
    // A script is always a file with a hash in its name, never written into the page.
    build: { assetsInlineLimit: 0 },
  },
  // The canonical address is always the real one, on every stage.
  site: site.origin,
  output: 'static',
  trailingSlash: 'always',
  build: {
    format: 'directory',
    // The stylesheet is tiny: inlining it saves a request. Its hash goes into the CSP below.
    inlineStylesheets: 'always',
  },
  compressHTML: true,
  // No Markdown yet. The default highlighter writes inline styles, which the CSP below blocks;
  // choose a CSP-friendly one when the blog is built.
  markdown: { syntaxHighlight: false },
  integrations: [
    markdownCopies(),
    ...(stage === 'prod'
      ? [
          sitemap({
            filter: (page) => IN_SITEMAP.has(page),
            // The day the words last changed, never the day of the build.
            serialize: (item) => ({ ...item, lastmod: IN_SITEMAP.get(item.url) }),
          }),
        ]
      : []),
  ],
  env: {
    schema: {
      SITE_STAGE: envField.enum({
        context: 'server',
        access: 'public',
        values: ['dev', 'prod'],
        default: 'dev',
      }),
      SIGNUP_ENDPOINT: envField.string({
        context: 'server',
        access: 'public',
        optional: true,
        startsWith: '/',
      }),
      COMMUNITY_ENDPOINT: envField.string({
        context: 'server',
        access: 'public',
        optional: true,
        startsWith: '/',
      }),
      LOGIN_ADDRESS: envField.string({ context: 'server', access: 'public', optional: true }),
      LOGIN_QUIET: envField.boolean({ context: 'server', access: 'public', default: false }),
      GTM_ID: envField.string({ context: 'server', access: 'public', optional: true }),
      PUSH_PUBLIC_KEY: envField.string({ context: 'server', access: 'public', optional: true }),
    },
  },
  security: {
    // A Content-Security-Policy in every page, with a hash for each inline style. Nothing is
    // allowed by default; no inline script, no eval, no other site but the login. The pages that ask
    // about counting visits add Google's addresses to their own copy (components/Counting.astro). CloudFront will send the
    // same policy as a header later, plus what a <meta> tag cannot carry (frame-ancestors).
    csp: {
      directives: [
        "default-src 'none'",
        // data: is for the mark and the patterns, which are drawn inside the stylesheet.
        "img-src 'self' data:",
        // Same-origin fetches only. Lighthouse reads /robots.txt from inside the page, and the
        // live-widget files under /live/ will be read this way later.
        `connect-src ${["'self'", loginOrigin].filter(Boolean).join(' ')}`,
        "base-uri 'none'",
        // Comments go to the login's host, where the session is.
        `form-action ${signupEndpoint || communityEndpoint ? ["'self'", loginOrigin].filter(Boolean).join(' ') : "'none'"}`,
      ],
    },
  },
});
