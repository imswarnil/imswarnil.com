// Small things every page shares: the chosen theme, menus that close, and the silent clip.
// It runs in the head, before anything is drawn, so a chosen theme never flashes the other one.
(() => {
  const root = document.documentElement;
  const KEY = 'sw-theme';
  const show = (theme) =>
    theme ? root.setAttribute('data-sw-theme', theme) : root.removeAttribute('data-sw-theme');
  try {
    const kept = localStorage.getItem(KEY);
    if (kept === 'light' || kept === 'dark') show(kept);
  } catch {
    // Storage is off: the page follows the reader's own setting.
  }

  const openMenus = () => document.querySelectorAll('details[data-sw-menu][open]');
  document.addEventListener('click', ({ target }) => {
    if (!(target instanceof Element)) return;
    for (const menu of openMenus()) if (!menu.contains(target)) menu.open = false;
    if (!target.closest('[data-sw-theme-toggle]')) return;
    // Light, dark, then back to the reader's own setting.
    const now = root.getAttribute('data-sw-theme');
    const other = matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark';
    const next = now === null ? other : now === other ? (other === 'dark' ? 'light' : 'dark') : '';
    show(next);
    try {
      if (next) localStorage.setItem(KEY, next);
      else localStorage.removeItem(KEY);
    } catch {
      // The choice lasts for this page.
    }
  });
  document.addEventListener('keydown', ({ key }) => {
    if (key !== 'Escape') return;
    for (const menu of openMenus()) {
      menu.open = false;
      menu.querySelector('summary')?.focus();
    }
  });

  // The clip is fetched and played only while it is on the screen, and never when less motion or
  // less data is asked for: the still picture is there instead.
  document.addEventListener('DOMContentLoaded', () => {
    const clip = document.querySelector('[data-quiet]');
    if (!clip || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (navigator.connection?.saveData) return;
    new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) clip.play().catch(() => {});
      else clip.pause();
    }).observe(clip);
  });
})();
