/** The buttons over the videos: each shows only its own topic or series. */
const chips = document.querySelector<HTMLElement>('[data-chips]');
const list = document.querySelector('[data-topics]');
if (chips && list) {
  chips.hidden = false;
  chips.addEventListener('click', ({ target }) => {
    const chip = (target as HTMLElement).closest<HTMLElement>('[data-topic]');
    if (!chip) return;
    const topic = chip.dataset.topic!;
    const change = () => {
      for (const one of chips.querySelectorAll('[data-topic]'))
        one.setAttribute('aria-pressed', String(one === chip));
      for (const item of list.querySelectorAll<HTMLElement>('[data-of]'))
        item.hidden = !!topic && !item.dataset.of!.split('|').includes(topic);
    };
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      document.startViewTransition(change);
    else change();
  });
}
