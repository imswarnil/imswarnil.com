/**
 * Site-wide facts, typed. The values live in ../site.json so that the build, the pages and
 * scripts/check-site.mjs all read the same file.
 *
 * For the owner to confirm before the first prod build (docs/aws-project.md lists these):
 *   - author.name and author.sameAs: the name comes from git config. The profiles are the ones
 *     the live site links to (YouTube, X, LinkedIn) and the GitHub account. "youtube" is the
 *     channel the first page points at, and "elsewhere" is the line of links in the foot.
 *   - securityContact: where security reports go (a page or a mailto: address).
 *   - aiCrawlers: one choice per crawler, "allow" or "disallow". The default is allow.
 */
import { PUSH_PUBLIC_KEY, SIGNUP_ENDPOINT, SITE_STAGE } from 'astro:env/server';
import type { Scene } from './components/Joke.astro';
import type { IconName } from './components/Icon.astro';
import data from '../site.json';

export type CrawlerChoice = 'allow' | 'disallow';

export const site = {
  origin: data.origin,
  name: data.name,
  language: data.language,
  author: data.author,
  /** The channel: the one place the first page sends people. */
  youtube: data.youtube,
  /** The other places, as a line of links in the foot. */
  elsewhere: data.elsewhere,
  /** The menu. Each is a "coming soon" page until the section is built. */
  sections: data.sections as {
    slug: Exclude<Scene, 'lost'>;
    name: string;
    line: string;
    icon: IconName;
    /** Said on the page while it is empty, with what is left to do. Jokes, all of it. */
    joke: string;
    left: { name: string; state: string; done: boolean }[];
  }[],
  /** Public projects that are online today: real ones only. */
  projects: data.projects as {
    name: string;
    line: string;
    kind: string;
    icon: IconName;
    url: string;
  }[],
  /** Who to write to, and where they are: shown on /privacy/. */
  contact: data.contact,
  securityContact: data.securityContact,
  aiCrawlers: data.aiCrawlers as Record<string, CrawlerChoice>,
  /** The default social image, 1200 x 630. */
  socialImage: { path: '/og/default.png', width: 1200, height: 630 },
} as const;

/** dev is never indexed. */
export const stage: 'dev' | 'prod' = SITE_STAGE;
export const isProd = stage === 'prod';

/** The sign-up API path, or undefined while it does not exist. */
export const signupEndpoint: string | undefined = SIGNUP_ENDPOINT;

/**
 * On the dev server only ("npm run dev"), the form is shown before its API exists, so the whole
 * page can be tried. scripts/dev-api.mjs answers it, and shows the email instead of sending it.
 * A build never does this: a form that goes nowhere would lose the addresses people type into it,
 * and scripts/check-site.mjs fails any build that has a form without SIGNUP_ENDPOINT.
 */
export const signupPreview: boolean = import.meta.env.DEV && signupEndpoint === undefined;
export const signupAction: string | undefined =
  signupEndpoint ?? (signupPreview ? '/api/v1/subscribe/' : undefined);

/** Accounts live behind the same API as the form, so they are switched on together. */
export const accountsOn: boolean = signupAction !== undefined;

/** The public key for browser notifications, or undefined while they are off. */
export const pushPublicKey: string | undefined = PUSH_PUBLIC_KEY;

/** The one canonical form of an address: https, no www, lower case, trailing slash. */
export function canonicalUrl(path: string): string {
  const clean = `/${path}/`.replace(/\/{2,}/g, '/').toLowerCase();
  return new URL(clean, site.origin).href;
}

export const personId = `${site.origin}/#person`;
export const websiteId = `${site.origin}/#website`;
