// What the bar does: the theme, the menu, and who is signed in. "root" is the document on this
// site, and the bar's own shadow root on every other one (/nav/v1.js carries this file as text, so
// it imports nothing). Whatever does not answer leaves the bar as it was: a set of links.
/** @param {Document | ShadowRoot} root */
export function wire(root) {
  const page = document.documentElement;
  const KEY = 'sw-theme';

  root.querySelector('[data-sw-theme-toggle]')?.addEventListener('click', () => {
    // Light, dark, then back to the reader's own setting.
    const now = page.getAttribute('data-sw-theme');
    const other = matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark';
    const next = now === null ? other : now === other ? (other === 'dark' ? 'light' : 'dark') : '';
    if (next) page.setAttribute('data-sw-theme', next);
    else page.removeAttribute('data-sw-theme');
    try {
      if (next) localStorage.setItem(KEY, next);
      else localStorage.removeItem(KEY);
    } catch {
      // Storage is off: the choice lasts for this page.
    }
  });

  const menus = /** @type {NodeListOf<HTMLDetailsElement>} */ (
    root.querySelectorAll('[data-sw-menu]')
  );
  // With a mouse a menu in the row opens as it is pointed at. A press still works, and on the way
  // to the panel nothing shuts.
  if (matchMedia('(hover: hover) and (pointer: fine)').matches)
    for (const menu of menus) {
      if (!menu.hasAttribute('data-hover')) continue;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let wait;
      menu.addEventListener('pointerenter', () => {
        clearTimeout(wait);
        const open = [...menus].some((one) => one !== menu && one.open);
        wait = setTimeout(
          () => {
            for (const one of menus) one.open = one === menu;
          },
          open ? 0 : 120,
        );
      });
      menu.addEventListener('pointerleave', () => {
        clearTimeout(wait);
        wait = setTimeout(() => (menu.open = false), 220);
      });
      // Opened by pointing at it: the press that follows does not shut it again.
      menu.querySelector('summary')?.addEventListener('click', (event) => {
        if (menu.open && event.detail) event.preventDefault();
      });
    }
  document.addEventListener('click', (event) => {
    for (const menu of menus) if (!event.composedPath().includes(menu)) menu.open = false;
  });
  document.addEventListener('keydown', ({ key }) => {
    if (key !== 'Escape') return;
    for (const menu of menus) {
      if (!menu.open) continue;
      menu.open = false;
      menu.querySelector('summary')?.focus();
    }
  });

  const door = /** @type {HTMLAnchorElement | null} */ (root.querySelector('[data-login]'));
  const me = /** @type {HTMLDetailsElement | null} */ (root.querySelector('[data-me]'));
  const letter = me?.querySelector('[data-letter]');
  const leave = /** @type {HTMLButtonElement | null} */ (me?.querySelector('[data-leave]'));
  const login = door?.dataset.login;
  if (!door || !login || !me || !letter || !leave) return;
  const home = new URL(login).origin;
  // The login sends people back only to a page of a project it knows.
  door.href = `${login}/?next=${encodeURIComponent(location.href.split('#')[0] ?? '')}`;
  const show = (/** @type {{ signedIn: boolean, name: string | null }} */ { signedIn, name }) => {
    door.hidden = signedIn;
    me.hidden = !signedIn;
    // The name is put in as text, never as HTML.
    letter.textContent = [...(name || 'S')][0]?.toUpperCase() ?? '';
    me.querySelector('summary')?.setAttribute(
      'aria-label',
      name ? `Your account, ${name}` : 'Your account',
    );
  };
  // The login takes a change from its own address alone. Elsewhere the dashboard has this button.
  leave.addEventListener('click', async () => {
    if (location.origin !== home) return location.assign(`${home}/dashboard/#profile`);
    leave.setAttribute('aria-busy', 'true');
    await fetch('/api/v1/auth/logout/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).catch(() => {});
    return location.reload();
  });
  // Asked once the page is there, so it never waits for this.
  const ask = () =>
    fetch(`${home}/api/v1/auth/who/`, {
      credentials: 'include',
      signal: AbortSignal.timeout(8000),
    })
      .then((answer) => (answer.ok ? answer.json() : Promise.reject(new Error())))
      .then(show)
      .catch(() => {});
  if (document.readyState === 'complete') ask();
  else addEventListener('load', ask);
}
