/**
 * Adverts. A place (edge/adverts.js) stays hidden, and nothing is asked of Google, until the visitor
 * said yes to adverts. Then the place shows with its size held, and is filled when it comes near.
 */
import { keptAdverts } from '../counting/choice';

const SRC = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js';
type Queue = { adsbygoogle?: unknown[] };
let asked = false;

function fill(place: HTMLElement) {
  const slot = place.querySelector<HTMLElement>('.sw-ad-slot');
  const { swAd: unit = '', swAdClient: client = '' } = place.dataset;
  if (!slot || slot.firstChild || !/^\d+$/.test(unit) || !/^ca-pub-\d+$/.test(client)) return;
  const ins = document.createElement('ins');
  ins.className = 'adsbygoogle';
  ins.style.display = 'block';
  ins.dataset.adClient = client;
  ins.dataset.adSlot = unit;
  if (place.classList.contains('sw-ad-article')) {
    ins.dataset.adFormat = 'fluid';
    ins.dataset.adLayout = 'in-article';
    ins.style.textAlign = 'center';
  } else if (place.classList.contains('sw-ad-feed')) {
    ins.dataset.adFormat = 'horizontal';
    ins.dataset.fullWidthResponsive = 'false';
  } else {
    // A place with a size asks for exactly that size, as it is drawn here.
    ins.style.width = `${slot.offsetWidth}px`;
    ins.style.height = `${slot.offsetHeight}px`;
  }
  slot.append(ins);
  if (!asked) {
    asked = true;
    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = `${SRC}?client=${client}`;
    document.head.append(script);
  }
  ((window as Queue).adsbygoogle ??= []).push({});
}

const places = document.querySelectorAll<HTMLElement>('[data-sw-ad]');
function show() {
  // Adverts may not load on this computer: the empty place shows where one will stand.
  const local = location.hostname === 'localhost';
  const near = new IntersectionObserver(
    (seen) => {
      for (const { isIntersecting, target } of seen)
        if (isIntersecting && (target as HTMLElement).offsetWidth) {
          near.unobserve(target);
          fill(target as HTMLElement);
        }
    },
    { rootMargin: '600px 0px' },
  );
  for (const place of places) {
    place.hidden = false;
    if (!local) near.observe(place);
  }
}
if (places.length) {
  if (keptAdverts() === 'yes') show();
  document.addEventListener('site:adverts', show, { once: true });
}
