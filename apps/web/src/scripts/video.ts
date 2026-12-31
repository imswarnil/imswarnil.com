/**
 * A video is a picture and a link until play is pressed: YouTube's player, and whatever it sets,
 * comes then and not before. A chapter (data-start) starts the player beside it at that second.
 */
import { note } from './note';

function start(play: HTMLAnchorElement, second = 0) {
  const player = play.parentElement!;
  const frame = player.querySelector('iframe') ?? document.createElement('iframe');
  frame.src = `https://www.youtube-nocookie.com/embed/${play.dataset.youtube}?autoplay=1&rel=0&start=${second}`;
  frame.title = play.dataset.title ?? '';
  frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
  frame.allowFullscreen = true;
  if (!frame.isConnected) player.append(frame);
  player.dataset.swPlaying = '';
  frame.focus();
  note('video_played', { video: play.dataset.youtube, second });
}

const plain = (event: MouseEvent) => !(event.metaKey || event.ctrlKey || event.shiftKey);
for (const play of document.querySelectorAll<HTMLAnchorElement>('[data-youtube]'))
  play.addEventListener('click', (event) => {
    if (!plain(event)) return;
    event.preventDefault();
    start(play);
  });
for (const chapter of document.querySelectorAll<HTMLAnchorElement>('[data-start]'))
  chapter.addEventListener('click', (event) => {
    const play = document.querySelector<HTMLAnchorElement>(
      `[data-youtube="${chapter.dataset.of}"]`,
    );
    if (!play || !plain(event)) return;
    event.preventDefault();
    start(play, Number(chapter.dataset.start));
    play.parentElement!.scrollIntoView({ block: 'nearest' });
  });
