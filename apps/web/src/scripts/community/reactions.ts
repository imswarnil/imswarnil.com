/** Like and dislike, with their totals. Not shown until the totals are known: never a made-up zero. */
import { community, type Reaction, type Totals } from './client';

export async function start(part: HTMLElement) {
  const { api: base, page } = part.dataset;
  const row = part.querySelector<HTMLElement>('[data-row]');
  const status = part.querySelector<HTMLElement>('[data-status]');
  if (!base || !page || !row || !status) return;
  const api = community(base);
  let yours: Reaction = 'none';

  const show = (totals: Totals) => {
    yours = totals.yours;
    for (const button of row.querySelectorAll<HTMLElement>('[data-reaction]')) {
      const kind = button.dataset.reaction as 'like' | 'dislike';
      button.setAttribute('aria-pressed', String(kind === yours));
      button.querySelector('[data-count]')!.textContent = String(totals[kind]);
    }
  };

  const first = await api.reactions(page);
  if (!first.ok) {
    status.textContent = 'Likes and dislikes are not working right now.';
    return;
  }
  show(first);
  row.hidden = false;
  status.textContent = '';

  let sending = false;
  row.addEventListener('click', async ({ target }) => {
    const button = target instanceof Element && target.closest<HTMLElement>('[data-reaction]');
    if (!button || sending) return;
    sending = true;
    // Pressing the same one again takes it back.
    const asked = button.dataset.reaction === yours ? 'none' : button.dataset.reaction;
    const answer = await api.react(page, asked as Reaction);
    sending = false;
    if (answer.ok) show(answer);
    status.textContent = !answer.ok
      ? 'That was not kept. Try again later.'
      : answer.yours === 'none'
        ? 'Taken back.'
        : 'Kept. Press it again to take it back.';
  });
}
