/**
 * robots.txt, built per stage.
 *   dev   every page says noindex, and a crawler has to be let in to read that: a page that is only
 *         blocked here can still be listed by its address. The files that cannot say it themselves
 *         are blocked. No sitemap is named.
 *   prod  everything may be crawled, and the sitemap is named. AI crawlers get the owner's two
 *         choices, "aiCrawlers" in site.json: one for search and answers, one for training.
 */
import type { APIRoute } from 'astro';
import { isProd, site } from '../site.config';

const ABOUT = {
  searchAndAnswers: 'AI crawlers that search, or fetch a page to answer a question',
  training: 'AI crawlers that collect text to train models',
};

export const GET: APIRoute = () => {
  const lines: string[] = [];

  if (!isProd) {
    lines.push(
      '# dev stage: never indexed. Each page says noindex, and may be read so that it can.',
      'User-agent: *',
      'Disallow: /*.md$',
      'Disallow: /llms.txt',
      'Disallow: /api/',
    );
  } else {
    lines.push('User-agent: *', 'Allow: /', 'Disallow: /api/', '');
    for (const kind of ['searchAndAnswers', 'training'] as const) {
      const { choice, agents } = site.aiCrawlers[kind];
      lines.push(`# ${ABOUT[kind]}: ${choice}`);
      lines.push(...agents.map((agent) => `User-agent: ${agent}`));
      // A crawler that is named reads its own group only, so the group repeats the rule for /api/.
      lines.push(...(choice === 'allow' ? ['Allow: /', 'Disallow: /api/'] : ['Disallow: /']), '');
    }
    lines.push(
      `Sitemap: ${site.origin}/sitemap-index.xml`,
      // The courses and projects, which are not files of this build: edge/works.js.
      `Sitemap: ${site.origin}/sitemap-works.xml`,
    );
  }

  return new Response(`${lines.join('\n')}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
