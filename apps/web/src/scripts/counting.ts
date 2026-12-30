/**
 * Counting visits, only for people who said yes. Until then nothing of Google's is asked for: no
 * script, no picture, no cookie. The container holds one Google Analytics tag, so a yes allows
 * that and nothing else: what adverts would need stays refused.
 */
const KEY = 'sw-counting';
type Choice = 'yes' | 'no';

const layer = ((window as unknown as { dataLayer?: unknown[] }).dataLayer ??= []);
// Google's tags read "arguments" objects here, and not arrays.
function gtag(..._: unknown[]) {
  // eslint-disable-next-line prefer-rest-params
  layer.push(arguments);
}

function kept(): Choice | null {
  try {
    const choice = localStorage.getItem(KEY);
    return choice === 'yes' || choice === 'no' ? choice : null;
  } catch {
    // Storage is off, so an answer could not be remembered: do not count, and do not ask each time.
    return 'no';
  }
}

function load(container: string) {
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

/** Google's own two cookies, on this name and on the ones above it. */
function forget() {
  const names = document.cookie.split('; ').map((cookie) => cookie.split('=')[0] ?? '');
  const parts = location.hostname.split('.');
  for (const name of names.filter((one) => /^_g(a|id|at)/.test(one)))
    for (let i = 0; i < parts.length; i += 1)
      for (const domain of ['', `; domain=.${parts.slice(i).join('.')}`])
        document.cookie = `${name}=; path=/; max-age=0${domain}`;
}

const part = document.querySelector<HTMLElement>('[data-counting]');
const container = part?.dataset.counting;
if (part && container) {
  const open = document.querySelector<HTMLButtonElement>('[data-counting-open]');
  let asked = false;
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

  part.addEventListener('click', ({ target }) => {
    const choice = (target as HTMLElement).closest('button')?.dataset.say as Choice | undefined;
    if (!choice) return;
    const now = kept();
    localStorage.setItem(KEY, choice);
    part.hidden = true;
    if (asked) open?.focus();
    asked = false;
    if (choice === 'yes' && now !== 'yes') load(container);
    if (choice === 'no' && now === 'yes') {
      forget();
      // What was loaded is only gone with a new page.
      location.reload();
    }
  });
}

export {};
