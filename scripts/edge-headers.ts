/** Prints the site's headers in Cloudflare's "_headers" form, from the one list they come from. */
import { customHeaders } from '../infra/lib/stacks/hosting-stack';

const { customHeaders: rules } = JSON.parse(customHeaders(false)) as {
  customHeaders: { pattern: string; headers: { key: string; value: string }[] }[];
};
const WHERE: Record<string, string> = {
  '**': '/*',
  '/_astro/**': '/_astro/*',
  '**/*.md': '/*.md',
};
for (const { pattern, headers } of rules) {
  if (!WHERE[pattern]) throw new Error(`No Cloudflare form for the pattern ${pattern}.`);
  console.log(WHERE[pattern]);
  for (const { key, value } of headers) {
    // Two rules for one header are joined with a comma there: the earlier one is taken off first.
    if (pattern !== '**') console.log(`  ! ${key}`);
    console.log(`  ${key}: ${value}`);
  }
}
