/**
 * The site at Cloudflare, for as long as AWS keeps CloudFront from this account. The pages are
 * files that Cloudflare serves by itself. Only seven things come through here (run_worker_first in
 * the wrangler files): the first page, which shows what is new (home.js), /api/, which goes on to AWS so that forms stay on the site's own address, /pulse/, which goes on to PostHog (pulse.js),
 * the courses, projects and videos written in the console (works.js, videos.js), YouTube's stills (/thumb/), the list the search reads (search.js), and the addresses of the old site
 * (redirects.js).
 */
import { home } from './home.js';
import { pulse } from './pulse.js';
import { moved } from './redirects.js';
import { searchable } from './search.js';
import { thumb } from './videos.js';
import { works, worksSitemap } from './works.js';

export default {
  /**
   * @param {Request} request
   * @param {{ API_HOST?: string, COMMUNITY?: string, HOME: string, LOGIN_ADDRESS?: string,
   *   WORKS?: { fetch: (address: string) => Promise<Response> },
   *   ASSETS: { fetch: (request: Request) => Promise<Response> } }} env
   * @param {{ waitUntil: (promise: Promise<unknown>) => void }} [context]
   */
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      // Comments are closed on a site that was built without them.
      const closed = !env.COMMUNITY && url.pathname.startsWith('/api/v1/community/');
      if (!env.API_HOST || closed) return new Response(null, { status: 404 });
      url.protocol = 'https:';
      url.hostname = env.API_HOST;
      // The login is at this address too, and its session is nobody else's business. The paths that
      // need a person go to the login's own Worker, which stands in front of this one.
      const headers = new Headers(request.headers);
      const cookies = (headers.get('cookie') ?? '')
        .split(/;\s*/)
        .filter((one) => !/^__Host-(?:access|refresh|leaving)=/.test(one));
      headers.set('cookie', cookies.join('; '));
      if (!cookies.join('')) headers.delete('cookie');
      // A link in an email answers with a redirect, which is for the visitor to follow.
      return fetch(new Request(new Request(url, request), { redirect: 'manual', headers }));
    }
    if (url.pathname.startsWith('/pulse/')) return pulse(request, url);
    if (url.pathname.startsWith('/thumb/')) return thumb(request, url);
    if (url.pathname === '/') return home(env, context);
    // The empty page is only for filling in.
    if (/^\/shell(\/|$)/.test(url.pathname)) url.pathname = '/nothing-here/';
    if (url.pathname === '/search.json') return searchable(env, context);
    if (url.pathname === '/sitemap-works.xml') return worksSitemap(env);
    const work = await works(url, env);
    if (work) return work;
    const found = moved(url, { home: env.HOME, login: env.LOGIN_ADDRESS });
    if (found)
      return new Response(null, {
        status: found.status,
        // A browser keeps a 301 for as long as it likes, and something new may be published here.
        headers: { location: found.to, 'cache-control': 'max-age=3600' },
      });
    return env.ASSETS.fetch(url.pathname === '/nothing-here/' ? new Request(url) : request);
  },
};
