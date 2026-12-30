/**
 * Prints the site's headers in Cloudflare's "_headers" form:  node edge/headers.js <staging|live>
 * Each page carries its full Content-Security-Policy in a <meta> tag; here is what a tag cannot say.
 * They are the ones CloudFront would send (infra/lib/stacks/site-stack.ts): a test compares them.
 */
import { argv } from 'node:process';
import { pathToFileURL } from 'node:url';

/** @param {boolean} indexable */
export const every = (indexable) => ({
  // One year, this host only.
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Permissions-Policy':
    'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), browsing-topics=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  ...(!indexable && { 'X-Robots-Tag': 'noindex' }),
});

/** Some paths say more. Two rules for one header are joined there, so the earlier is taken off. */
const SOME = {
  // Files with a hash in their name never change.
  '/_astro/*': ['Cache-Control', 'public, max-age=31536000, immutable'],
  '/*.md': ['Content-Type', 'text/markdown; charset=utf-8'],
  // The bar on every other project: a change reaches them within the hour.
  '/nav/*': ['Cache-Control', 'public, max-age=3600'],
};

/** @param {boolean} indexable */
export const headersFile = (indexable) =>
  [
    '/*',
    ...Object.entries(every(indexable)).map(([name, value]) => `  ${name}: ${value}`),
    ...Object.entries(SOME).flatMap(([path, [name, value]]) => [
      path,
      `  ! ${name}`,
      `  ${name}: ${value}`,
    ]),
    '',
  ].join('\n');

if (import.meta.url === pathToFileURL(argv[1] ?? '').href)
  process.stdout.write(headersFile(argv[2] === 'live'));
