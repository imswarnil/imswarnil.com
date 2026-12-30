/**
 * The site at Cloudflare, for as long as AWS keeps CloudFront from this account. The pages are
 * files that Cloudflare serves by itself. Only two things come through here (run_worker_first in
 * the wrangler files): /api/, which goes on to AWS so that forms stay on the site's own address,
 * and the addresses of the old site (redirects.js).
 */
import { moved } from './redirects.js';

export default {
  /**
   * @param {Request} request
   * @param {{ API_HOST?: string, HOME: string, LOGIN_ADDRESS?: string,
   *   ASSETS: { fetch: (request: Request) => Promise<Response> } }} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      if (!env.API_HOST) return new Response(null, { status: 404 });
      url.protocol = 'https:';
      url.hostname = env.API_HOST;
      // A link in an email answers with a redirect, which is for the visitor to follow.
      return fetch(new Request(new Request(url, request), { redirect: 'manual' }));
    }
    const found = moved(url, { home: env.HOME, login: env.LOGIN_ADDRESS });
    if (found) return new Response(null, { status: found.status, headers: { location: found.to } });
    return env.ASSETS.fetch(request);
  },
};
