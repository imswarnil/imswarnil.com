/**
 * Site-wide facts, typed. The values live in ../site.json so that the build, the pages and
 * scripts/check-site.mjs all read the same file.
 *
 * For the owner to confirm before the first prod build (docs/aws-project.md lists these):
 *   - author.name and author.sameAs: the name comes from git config. The profiles are the ones
 *     the live site links to (YouTube, X, LinkedIn) and the GitHub account. "youtube" is the
 *     channel the first page points at, and "elsewhere" is the line of links in the foot.
 *   - securityContact: where security reports go (a page or a mailto: address).
 *   - aiCrawlers: one choice for the crawlers that search and answer, and one for those that
 *     collect text to train models: "allow" or "disallow". The default is allow for both.
 *
 * "pages" lists every page that search engines may show, with its title, its description, its card
 * and the day its words last changed. The page, the sitemap, /llms.txt, the Markdown copies and the
 * site checks all read it: a new page starts with a line there.
 */
import {
  COMMUNITY_ENDPOINT,
  GTM_ID,
  LOGIN_ADDRESS,
  LOGIN_QUIET,
  PUSH_PUBLIC_KEY,
  SIGNUP_ENDPOINT,
  SITE_STAGE,
} from 'astro:env/server';
import type { Place } from './bar/html';
import type { Props as SeoProps } from './components/Seo.astro';
import type { IconName } from './icons';
import data from '../site.json';

export type CrawlerChoice = 'allow' | 'disallow';

export interface PageInfo {
  path: string;
  name: string;
  icon?: IconName;
  title: string;
  description: string;
  card: string;
  modified: string;
}

export const site = {
  origin: data.origin,
  name: data.name,
  language: data.language,
  author: data.author,
  /** The channel: the one place the first page sends people. */
  youtube: data.youtube,
  /** The other places, as a line of links in the foot. */
  elsewhere: data.elsewhere,
  /** The blog: a site of its own. */
  blog: data.blog,
  /** The places in the bar, the same on every project (bar/html.ts). */
  bar: data.bar as Place[],
  /** What is not built yet. Each is a "coming soon" page until the section is built. */
  sections: data.sections as {
    slug: string;
    name: string;
    line: string;
    icon: IconName;
    /** Said on the page while it is empty, with what is left to do. Jokes, all of it. */
    joke: string;
    left: { name: string; state: string; done: boolean }[];
  }[],
  /** The videos, the one to start with first. "chapters": the second it starts at, and what happens. */
  videos: data.videos as unknown as {
    id: string;
    slug: string;
    title: string;
    at: string;
    seconds: number;
    line: string;
    chapters: [number, string][];
  }[],
  /** The schedule in the foot. Only what is decided: a date goes here once there is one. */
  next: data.next,
  /** Public projects that are online today: real ones only. */
  projects: data.projects as {
    name: string;
    /** Its page: /projects/<slug>/, written in the console. */
    slug: string;
    line: string;
    kind: string;
    icon: IconName;
    url: string;
  }[],
  /** Who to write to, and where they are: shown on /privacy/. */
  contact: data.contact,
  securityContact: data.securityContact,
  aiCrawlers: data.aiCrawlers as Record<
    'searchAndAnswers' | 'training',
    { choice: CrawlerChoice; agents: string[] }
  >,
  pages: data.pages as PageInfo[],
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

/**
 * Where people sign in, for this site and every other project: a repo of its own. Undefined: there
 * are no accounts. The session belongs to that host, so whatever needs a person is asked for there.
 */
export const loginAddress: string | undefined = LOGIN_QUIET ? undefined : LOGIN_ADDRESS;
/** The bar always has the way in. With LOGIN_QUIET no other part of the site invites people. */
export const barLogin = { login: LOGIN_ADDRESS };

/** The tag manager container, or undefined: then no page says a word about counting visits. */
export const gtmId: string | undefined = GTM_ID;

/** The community API path, or undefined while it does not exist. "npm run dev" has a stand-in. */
export const communityEndpoint: string | undefined =
  COMMUNITY_ENDPOINT ?? (import.meta.env.DEV ? '/api/v1/community/' : undefined);

/** The public key for browser notifications, or undefined while they are off. */
export const pushPublicKey: string | undefined = PUSH_PUBLIC_KEY;

/** The one canonical form of an address: https, no www, lower case, trailing slash. */
export function canonicalUrl(path: string): string {
  const clean = `/${path}/`.replace(/\/{2,}/g, '/').toLowerCase();
  return new URL(clean, site.origin).href;
}

/** Where the owner lives, for a search engine: the city and the country, and nothing nearer. */
export const homeLocation = { '@type': 'Place', name: data.contact.place };
export const personId = `${site.origin}/#person`;
export const websiteId = `${site.origin}/#website`;

export function pageInfo(path: string): PageInfo {
  const found = site.pages.find((page) => page.path === path);
  if (!found) throw new Error(`${path} is not in "pages" in site.json.`);
  return found;
}

/** The Markdown copy of a page: /contact/ is also /contact.md, and the first page /index.md. */
export const markdownPath = (path: string) =>
  path === '/' ? '/index.md' : `${path.slice(0, -1)}.md`;

/** The trail over the title of a page one step in. The page and its JSON-LD both use it. */
export const trailTo = (name: string, path: string) => [
  { name: 'Home', path: '/' },
  { name, path },
];

/**
 * Everything <head> needs for a page of site.json, with its trail and its structured data.
 * "type" is the schema.org kind of page; "more" is added to that object; "also" stands beside it.
 */
export function pageSeo(
  path: string,
  type = 'WebPage',
  more: Record<string, unknown> = {},
  also: Record<string, unknown>[] = [],
): SeoProps & { modified: Date } {
  const { name, title, description, card, modified: day } = pageInfo(path);
  const url = canonicalUrl(path);
  const modified = new Date(`${day}T00:00:00Z`);
  return {
    title,
    description,
    path,
    modified,
    image: card,
    imageAlt: path === '/' ? 'I am coming back to YouTube.' : `${name}: ${site.name}`,
    markdown: markdownPath(path),
    breadcrumbs: path === '/' ? [] : trailTo(name, path),
    jsonLd: [
      {
        '@type': type,
        '@id': `${url}#webpage`,
        url,
        name: title,
        description,
        inLanguage: site.language,
        isPartOf: { '@id': websiteId },
        dateModified: modified.toISOString(),
        ...more,
      },
      ...also,
    ],
  };
}
