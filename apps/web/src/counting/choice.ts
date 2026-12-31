/**
 * The answer to "may I count your visit?". One cookie for imswarnil.com and the blog, so that
 * nobody is asked twice. It holds yes or no and nothing else.
 */
const NAME = 'sw-count';
const HALF_A_YEAR = 15_552_000;
export type Choice = 'yes' | 'no';

const wide = () =>
  /(^|\.)imswarnil\.com$/.test(location.hostname) ? '; domain=.imswarnil.com' : '';

/** The same for adverts: a yes to counting was never a yes to these. */
const ADVERTS = 'sw-ads';

function read(name: string): Choice | null {
  // Where nothing can be remembered: do not count, and do not ask on every page.
  if (!navigator.cookieEnabled) return 'no';
  const found = new RegExp(`(?:^|; )${name}=(yes|no)(?:;|$)`).exec(document.cookie);
  return (found?.[1] as Choice | undefined) ?? null;
}

export const kept = () => read(NAME);
export const keptAdverts = () => read(ADVERTS);

function write(name: string, choice: Choice) {
  document.cookie = `${name}=${choice}; path=/; max-age=${HALF_A_YEAR}; samesite=lax; secure${wide()}`;
}

export const keep = (choice: Choice) => write(NAME, choice);
export const keepAdverts = (choice: Choice) => write(ADVERTS, choice);

/** What Google Analytics and PostHog left in this browser. */
export function forget() {
  const ours = (name: string) => /^(_g(a|id|at)|ph_|__ph_|(lastS|s)eenSurvey)/.test(name);
  const names = document.cookie.split('; ').map((cookie) => cookie.split('=')[0] ?? '');
  const parts = location.hostname.split('.');
  for (const name of names.filter(ours))
    for (let i = 0; i < parts.length; i += 1)
      for (const domain of ['', `; domain=.${parts.slice(i).join('.')}`])
        document.cookie = `${name}=; path=/; max-age=0${domain}`;
  for (const store of [localStorage, sessionStorage])
    for (const name of Object.keys(store).filter(ours)) store.removeItem(name);
}
