/**
 * A video is a picture and a link until play is pressed: YouTube's player, and whatever it sets,
 * comes then and not before. A chapter (data-start) goes to that second, and while the video plays
 * the chapter it is in is marked. The player says where it is by itself, in messages: no script of
 * YouTube's is on the page. ?t=90 in the address is where a shared moment starts.
 */
import { note } from './note';

const HOST = 'https://www.youtube-nocookie.com';
const chapters = [...document.querySelectorAll<HTMLAnchorElement>('[data-chapters] [data-start]')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

let last = -1;
/** Marks the chapter at this second, and keeps it in view inside its own list. */
function mark(second: number) {
  const now = chapters.findLastIndex(({ dataset }) => Number(dataset.start) <= second + 0.3);
  if (now === last) return;
  last = now;
  for (const [i, chapter] of chapters.entries())
    if (i === now) chapter.setAttribute('aria-current', 'true');
    else chapter.removeAttribute('aria-current');
  const list = chapters[now]?.closest<HTMLElement>('[data-chapters]');
  if (!list || list.scrollHeight <= list.clientHeight) return;
  const at = chapters[now]!.parentElement!;
  list.scrollTo({
    top: at.offsetTop - list.offsetTop - list.clientHeight / 3,
    behavior: reduced.matches ? 'auto' : 'smooth',
  });
}

/** Asks a player to do something, in the words its frame understands. */
const tell = (frame: HTMLIFrameElement, func: string, args: unknown[] = []) =>
  frame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), HOST);

function start(play: HTMLAnchorElement, second = 0) {
  const player = play.parentElement!;
  const before = player.querySelector('iframe');
  if (before) {
    tell(before, 'seekTo', [second, true]);
    tell(before, 'playVideo');
    return mark(second);
  }
  const frame = document.createElement('iframe');
  frame.src = `${HOST}/embed/${play.dataset.youtube}?autoplay=1&rel=0&start=${second}&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
  frame.title = play.dataset.title ?? '';
  frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
  frame.allowFullscreen = true;
  frame.addEventListener('load', () =>
    frame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1 }), HOST),
  );
  addEventListener('message', ({ origin, source, data }) => {
    if (origin !== HOST || source !== frame.contentWindow || typeof data !== 'string') return;
    try {
      const at: unknown = JSON.parse(data)?.info?.currentTime;
      if (typeof at === 'number') mark(at);
    } catch {
      // Not a message of the player's.
    }
  });
  player.append(frame);
  player.dataset.swPlaying = '';
  frame.focus();
  mark(second);
  note('video_played', { video: play.dataset.youtube, second });
}

const plain = (event: MouseEvent) => !(event.metaKey || event.ctrlKey || event.shiftKey);
for (const play of document.querySelectorAll<HTMLAnchorElement>('[data-youtube]'))
  play.addEventListener('click', (event) => {
    if (!plain(event)) return;
    event.preventDefault();
    // A video in a text may begin later than at its beginning.
    start(play, Number(play.dataset.from ?? 0));
  });

/** Goes to a second of whichever player the chapter belongs to. */
function go(of: string | undefined, second: number) {
  const play = document.querySelector<HTMLAnchorElement>(`[data-youtube="${of}"]`);
  const file = document.querySelector<HTMLVideoElement>('[data-video]');
  if (play) start(play, second);
  else if (file) {
    file.currentTime = second;
    file.play().catch(() => {});
  } else return false;
  (play?.parentElement ?? file)!.scrollIntoView({ block: 'nearest' });
  return true;
}
for (const chapter of document.querySelectorAll<HTMLAnchorElement>('[data-start]'))
  chapter.addEventListener('click', (event) => {
    if (plain(event) && go(chapter.dataset.of, Number(chapter.dataset.start)))
      event.preventDefault();
  });
document
  .querySelector<HTMLVideoElement>('[data-video]')
  ?.addEventListener('timeupdate', ({ target }) => mark((target as HTMLVideoElement).currentTime));

// A shared moment: it is marked and play starts there, but only when play is pressed.
const asked = Number(new URLSearchParams(location.search).get('t'));
if (asked > 0 && chapters.length) {
  mark(asked);
  const play = document.querySelector<HTMLAnchorElement>(
    `[data-youtube="${chapters[0]!.dataset.of}"]`,
  );
  play?.addEventListener(
    'click',
    (event) => {
      if (!plain(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      start(play, asked);
    },
    { once: true, capture: true },
  );
  const file = document.querySelector<HTMLVideoElement>('[data-video]');
  if (file) file.currentTime = asked;
}
