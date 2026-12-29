// Small things every page shares: the chosen theme, menus that close, and
// the contents list that follows the reader.
// It runs in the head, before anything is drawn, so a chosen theme never flashes the other one.
(() => {
  const root = document.documentElement;
  // Says that scripts run, so that what a script will replace is not drawn first (site.css).
  root.dataset.js = '';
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

  // The contents list: the part at the top of the window is the one being read.
  document.addEventListener('DOMContentLoaded', () => {
    const links = [...document.querySelectorAll('.sw-toc a[href^="#"]')];
    const heads = links.map((link) => document.getElementById(link.hash.slice(1)));
    if (!links.length || heads.includes(null)) return;
    let waiting = false;
    const follow = () => {
      waiting = false;
      const line = innerHeight / 4;
      const atEnd = scrollY > 0 && scrollY + innerHeight >= root.scrollHeight - 2;
      const now = atEnd
        ? heads.length - 1
        : heads.findLastIndex((head) => head.getBoundingClientRect().top <= line);
      links.forEach((link, i) =>
        i === now
          ? link.setAttribute('aria-current', 'true')
          : link.removeAttribute('aria-current'),
      );
    };
    const ask = () => {
      if (!waiting) requestAnimationFrame(follow);
      waiting = true;
    };
    addEventListener('scroll', ask, { passive: true });
    addEventListener('resize', ask);
    follow();
  });
})();
