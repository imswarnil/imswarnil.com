/**
 * robots.txt, built per stage.
 *   dev   nothing may be crawled, and no sitemap is named
 *   prod  everything may be crawled; each AI crawler gets its own stated choice (site.json)
 */
import type { APIRoute } from 'astro';
import { isProd, site } from '../site.config';

export const GET: APIRoute = () => {
  const lines: string[] = [];

  if (!isProd) {
    lines.push('# dev stage: never indexed', 'User-agent: *', 'Disallow: /');
  } else {
    // The owner's wish. It keeps honest crawlers out and nobody else: the lock is the login.
    lines.push('User-agent: *', 'Disallow: /admin/', 'Allow: /', '');
    lines.push('# AI crawlers: one choice each, set in apps/web/site.json');
    for (const [agent, choice] of Object.entries(site.aiCrawlers)) {
      lines.push(
        `User-agent: ${agent}`,
        ...(choice === 'allow' ? ['Disallow: /admin/', 'Allow: /'] : ['Disallow: /']),
        '',
      );
    }
    lines.push(`Sitemap: ${site.origin}/sitemap-index.xml`);
  }

  return new Response(`${lines.join('\n')}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
