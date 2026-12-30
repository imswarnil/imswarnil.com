/**
 * The site at Cloudflare, for as long as AWS keeps CloudFront from this account. The pages are
 * files that Cloudflare serves by itself; only /api/ comes through here, and goes on to AWS. That
 * keeps forms and cookies on the site's own address.
 */
export default {
  /** @param {Request} request @param {{ API_HOST: string }} env */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!env.API_HOST || !url.pathname.startsWith('/api/'))
      return new Response(null, { status: 404 });
    url.protocol = 'https:';
    url.hostname = env.API_HOST;
    // A link in an email answers with a redirect, which is for the visitor to follow.
    return fetch(new Request(new Request(url, request), { redirect: 'manual' }));
  },
};
