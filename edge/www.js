/** www.imswarnil.com: every address goes to the one without www, or straight to where it is now.
 * Only the site's Worker knows if there is a login, so /login/ takes two steps. */
import { LOGIN, moved } from './redirects.js';

export default {
  /** @param {Request} request @param {{ HOME: string }} env */
  fetch(request, { HOME: home }) {
    const url = new URL(request.url);
    const { to, status } = (LOGIN.test(url.pathname) ? null : moved(url, { home })) ?? {
      to: home + url.pathname + url.search,
      status: 301,
    };
    return new Response(null, { status, headers: { location: to } });
  },
};
