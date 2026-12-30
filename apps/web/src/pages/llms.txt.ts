/**
 * /llms.txt (https://llmstxt.org): what this site is and where its pages are, for a reader that is
 * a program. Everything comes from site.json, and each page is linked as its Markdown copy.
 */
import type { APIRoute } from 'astro';
import { markdownPath, site } from '../site.config';

export const GET: APIRoute = () => {
  const at = (path: string) => new URL(path, site.origin).href;
  const [home, ...rest] = site.pages;
  const soon = site.sections.map(({ name }) => name).join(', ');
  const lines = [
    `# ${site.name}`,
    '',
    `> The personal site of ${site.author.name}. ${home?.description ?? ''}`,
    '',
    `Not built yet, so there is nothing to read there: ${soon}. The projects below are online.`,
    '',
    `${site.author.name} lives in ${site.contact.place}.`,
    '',
    '## Pages',
    '',
    `- [First page](${at(markdownPath('/'))}): ${home?.description ?? ''}`,
    ...rest.map(
      ({ path, name, description }) => `- [${name}](${at(markdownPath(path))}): ${description}`,
    ),
    '',
    '## Projects',
    '',
    ...site.projects.map(({ name, url, line }) => `- [${name}](${url}): ${line}`),
    '',
    '## Elsewhere',
    '',
    `- [Blog](${site.blog}): longer writing, on a site of its own`,
    ...site.elsewhere.map(({ name, url }) => `- [${name}](${url})`),
    `- Email: ${site.contact.email}`,
  ];
  return new Response(`${lines.join('\n')}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
