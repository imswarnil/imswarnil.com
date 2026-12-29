/** Runs "start" for each part of the page when it comes near the window, and once only. */
export function near(selector: string, start: (part: HTMLElement) => Promise<void>) {
  const watch = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        watch.unobserve(target);
        const part = target as HTMLElement;
        start(part).catch(() => {
          // The script itself did not arrive. The part says so, if it has a place for it.
          const status = part.querySelector<HTMLElement>('[data-status]');
          if (status) status.textContent = 'This part did not load. Reload the page to try again.';
        });
      }
    },
    { rootMargin: '300px' },
  );
  for (const part of document.querySelectorAll<HTMLElement>(selector)) watch.observe(part);
}
