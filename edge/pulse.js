/**
 * PostHog, on the site's own address: /pulse/... goes on to PostHog in the European Union. A page
 * asks for it only after a yes (apps/web/src/counting/). Nothing of the visitor's session goes along.
 */
const API = 'eu.i.posthog.com';
const FILES = 'eu-assets.i.posthog.com';
const OPEN = /^\/pulse(\/(static|array|e|i|s|flags|api\/surveys)(?:\/[\w./-]*)?)$/;

/** @param {Request} request @param {URL} url @returns {Promise<Response>} */
export async function pulse(request, url) {
  const [, path, first] = OPEN.exec(url.pathname) ?? [];
  if (!path || !['GET', 'HEAD', 'POST', 'OPTIONS'].includes(request.method))
    return new Response(null, { status: 404 });
  const file = first === 'static' || first === 'array';
  const headers = new Headers(request.headers);
  for (const name of ['cookie', 'authorization']) headers.delete(name);
  const from = request.headers.get('cf-connecting-ip');
  if (from) headers.set('x-forwarded-for', from);
  const answer = await fetch(`https://${file ? FILES : API}${path}${url.search}`, {
    method: request.method,
    headers,
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer(),
    redirect: 'manual',
  });
  const back = new Headers(answer.headers);
  back.delete('set-cookie');
  return new Response(answer.body, { status: answer.status, headers: back });
}
