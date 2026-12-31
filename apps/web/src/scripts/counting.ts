/**
 * Counting visits, only for people who said yes. Until then nothing of Google's or PostHog's is
 * asked for: no script, no picture, no cookie. The container holds one Google Analytics tag, so a
 * yes allows that and PostHog, and nothing else: what adverts would need stays refused.
 */
import { forget, keep, kept, type Choice } from '../counting/choice';
import { start, stop } from '../counting/posthog';

const layer = ((window as unknown as { dataLayer?: unknown[] }).dataLayer ??= []);
// Google's tags read "arguments" objects here, and not arrays.
function gtag(..._: unknown[]) {
  // eslint-disable-next-line prefer-rest-params
  layer.push(arguments);
}

function load(container: string) {
  start();
  gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied',
  });
  gtag('consent', 'update', { analytics_storage: 'granted' });
  layer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${container}`;
  document.head.append(script);
}

const part = document.querySelector<HTMLElement>('[data-counting]');
const container = part?.dataset.counting;
if (part && container) {
  const open = document.querySelector<HTMLButtonElement>('[data-counting-open]');
  let asked = false;
  // The answer of before was about Google alone.
  localStorage.removeItem('sw-counting');
  if (open) {
    open.hidden = false;
    open.addEventListener('click', () => {
      asked = true;
      part.hidden = false;
      part.querySelector('button')?.focus();
    });
  }
  const before = kept();
  if (before === 'yes') load(container);
  else if (before === null) part.hidden = false;
  // Google writes once more while a page is being left, so a no clears on the next page too.
  else forget();

  part.addEventListener('click', ({ target }) => {
    const choice = (target as HTMLElement).closest('button')?.dataset.say as Choice | undefined;
    if (!choice) return;
    const now = kept();
    keep(choice);
    part.hidden = true;
    if (asked) open?.focus();
    asked = false;
    if (choice === 'yes' && now !== 'yes') load(container);
    if (choice === 'no' && now === 'yes') {
      stop();
      forget();
      // What was loaded is only gone with a new page.
      location.reload();
    }
  });
}
