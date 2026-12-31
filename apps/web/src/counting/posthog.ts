/**
 * PostHog: visits, clicks, speed, errors, recordings of what the page showed, and one question at
 * the end of a page. Called only after a yes. Its script comes through the site's own address
 * (edge/pulse.js), in one fixed version.
 */
import { posthog as project } from '../../site.json';

const VERSION = '1.468.0';
interface PostHog {
  capture: (event: string, facts?: Record<string, unknown>) => void;
  opt_out_capturing: () => void;
}
const place = window as unknown as { posthog?: unknown };
let ready: PostHog | undefined;
const waiting: [string, Record<string, unknown> | undefined][] = [];

function count(event: string, facts?: Record<string, unknown>) {
  if (ready) ready.capture(event, facts);
  else waiting.push([event, facts]);
}

/** "Was this useful?", under what was read. The answers are in PostHog, under Surveys. */
function useful() {
  const { id, question } = project.survey;
  const after = document.querySelector('[data-useful], body.post-template article.post');
  const key = `sw-useful:${location.pathname}`;
  if (!after || sessionStorage.getItem(key)) return;
  const row = document.createElement('div');
  row.className = 'sw-cluster';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Was this useful?');
  const words = document.createElement('span');
  words.className = 'sw-ui';
  words.setAttribute('role', 'status');
  words.textContent = 'Was this useful?';
  row.append(words);
  for (const answer of ['Yes', 'No']) {
    const button = document.createElement('button');
    button.className = 'sw-btn sw-btn-sm';
    button.type = 'button';
    button.textContent = answer;
    button.addEventListener('click', () => {
      count('survey sent', {
        $survey_id: id,
        $survey_name: 'Was this useful?',
        [`$survey_response_${question}`]: answer,
      });
      sessionStorage.setItem(key, answer);
      words.textContent = 'Thank you. That helps.';
      for (const one of row.querySelectorAll('button')) one.remove();
    });
    row.append(button);
  }
  after.append(row);
  count('survey shown', { $survey_id: id, $survey_name: 'Was this useful?' });
}

/** What is worth a name of its own. The pages say it (scripts/lessons.ts), or it is seen here. */
function listen() {
  document.addEventListener('sw-note', (event) => {
    const { name, ...facts } = (event as CustomEvent<{ name: string }>).detail;
    count(name, facts);
  });
  document.addEventListener('click', ({ target }) => {
    const link = (target as Element).closest?.<HTMLAnchorElement>('a[href]');
    if (link && /(^|\.)(youtube\.com|youtu\.be)$/.test(link.hostname))
      count('youtube_opened', { address: link.href });
  });
  // Ghost's own forms. Which form it was, and never what was typed.
  document.addEventListener('submit', ({ target }) => {
    const form = (target as HTMLElement).dataset.membersForm;
    if (form) count(form === 'signin' ? 'signin_asked' : 'newsletter_signup', { form });
  });
}

export function start() {
  // An address with a key in it is a way in, and nobody else's business.
  if (/[?&](token|uuid|key|action|otc)=/.test(location.search)) return;
  if (/^\/(account|sign-in|sign-up)\//.test(location.pathname)) return;
  const own = /(^|\.)imswarnil\.com$/.test(location.hostname);
  const host = `${own ? 'https://imswarnil.com' : location.origin}/pulse`;
  const settings = {
    api_host: host,
    ui_host: 'https://eu.posthog.com',
    defaults: '2026-08-30',
    person_profiles: 'identified_only',
    mask_personal_data_properties: true,
    custom_personal_data_properties: ['token', 'uuid', 'key', 'email'],
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: '.site-bar-face, .sw-face, [data-private], [data-email]',
      blockSelector: 'iframe, .adsbygoogle',
    },
    loaded: (made: PostHog) => {
      ready = made;
      for (const [event, facts] of waiting.splice(0)) made.capture(event, facts);
    },
  };
  // What its script looks for when it arrives.
  place.posthog = Object.assign([], { _i: [[project.token, settings, 'posthog']], __SV: 1 });
  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.src = `${host}/static/${VERSION}/array.js`;
  document.head.append(script);
  listen();
  useful();
}

export const stop = () => ready?.opt_out_capturing();
