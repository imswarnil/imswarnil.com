// imswarnil.com: static output, no JavaScript shipped unless a page needs it.
//
// Four settings come from the environment, and all are validated here and in the env schema:
//   SITE_STAGE        dev (default) or prod. dev is never indexed: noindex on every page,
//                     which robots.txt lets a crawler read, and no sitemap. A forgotten variable gives the safe result.
//   SIGNUP_ENDPOINT   same-origin path of the newsletter sign-up API, e.g. /api/v1/subscribe/.
//                     Unset (today): the page has no form. It is set only once the API exists.
//   COMMUNITY_ENDPOINT  same-origin path of the community API, /api/v1/community/. It carries
//                     comments, the guestbook, likes, feedback and contact messages. Unset: each
//                     of those says that it is not switched on, and gives the email address.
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
}

/** Pages that are never in search results are never in the sitemap: only site.json's "pages" are. */
const IN_SITEMAP = new Map(
  site.pages.map(({ path, modified }) => [new URL(path, site.origin).href, modified]),
);

export default defineConfig({
  vite: {
    plugins: devPlugins,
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
      PUSH_PUBLIC_KEY: envField.string({ context: 'server', access: 'public', optional: true }),
    },
  },
  security: {
    // A Content-Security-Policy in every page, with a hash for each inline style. Nothing is
    // allowed by default; no inline script, no eval, no other site. CloudFront will send the
    // same policy as a header later, plus what a <meta> tag cannot carry (frame-ancestors).
    csp: {
      directives: [
        "default-src 'none'",
        "img-src 'self'",
        // Same-origin fetches only. Lighthouse reads /robots.txt from inside the page, and the
        // live-widget files under /live/ will be read this way later.
        "connect-src 'self'",
        "base-uri 'none'",
        `form-action ${signupEndpoint || communityEndpoint ? "'self'" : "'none'"}`,
      ],
    },
  },
});
