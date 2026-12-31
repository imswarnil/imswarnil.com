/**
 * /count/v1.js: the same question and the same counting on the blog, in one line of its header code
 * (Ghost, Settings > Code injection). Google Analytics is in that code already, and refused until a
 * yes; Google's own message about adverts comes first where it is shown.
 */
import { forget, keep, kept, type Choice } from './choice';
import { start, stop } from './posthog';
import css from './blog.css';

type Consent = (listen: (state: { eventStatus?: string }, ok: boolean) => void) => void;
const world = window as unknown as {
  gtag?: (...what: unknown[]) => void;
  __tcfapi?: (command: string, version: number, listen: Parameters<Consent>[0]) => void;
};

function begin() {
  world.gtag?.('consent', 'update', { analytics_storage: 'granted' });
  start();
}

const sheet = new CSSStyleSheet();
sheet.replaceSync(css);
document.adoptedStyleSheets.push(sheet);

const part = document.createElement('aside');
part.className = 'site-ask';
part.hidden = true;
part.setAttribute('aria-label', 'Counting visits');
part.innerHTML = `<div class="sw-wrap site-ask-in"><p class="sw-ui">May I count your visit with Google Analytics and PostHog? They set cookies, so nothing is kept until you say yes. <a class="sw-link" href="https://imswarnil.com/privacy/#counting">What they count</a></p><p class="sw-btns"><button class="sw-btn" type="button" data-say="yes">Yes, count it</button><button class="sw-btn" type="button" data-say="no">No</button></p></div>`;
document.body.append(part);

const again = document.createElement('button');
again.type = 'button';
again.textContent = 'Counting visits';
let asked = false;
again.addEventListener('click', () => {
  asked = true;
  part.hidden = false;
  part.querySelector('button')!.focus();
});
document.querySelector('.sw-foot-end')?.append(again);

part.addEventListener('click', ({ target }) => {
  const choice = (target as Element).closest('button')?.dataset.say as Choice | undefined;
  if (!choice) return;
  const before = kept();
  keep(choice);
  part.hidden = true;
  if (asked) again.focus();
  asked = false;
  if (choice === 'yes' && before !== 'yes') begin();
  if (choice === 'no' && before === 'yes') {
    stop();
    forget();
    location.reload();
  }
});

/** After Google's message, never on top of it. */
function ask() {
  const show = () => {
    if (kept() === null) part.hidden = false;
  };
  setTimeout(() => {
    if (!world.__tcfapi) return show();
    world.__tcfapi('addEventListener', 2, ({ eventStatus }, ok) => {
      if (ok && (eventStatus === 'tcloaded' || eventStatus === 'useractioncomplete')) show();
    });
  }, 2500);
}
if (kept() === 'yes') begin();
else if (kept() === null) ask();
else forget();
