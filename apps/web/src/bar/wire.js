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

  const menu = /** @type {HTMLDetailsElement | null} */ (root.querySelector('[data-sw-menu]'));
  if (menu) {
    document.addEventListener('click', (event) => {
      if (!event.composedPath().includes(menu)) menu.open = false;
    });
    document.addEventListener('keydown', ({ key }) => {
      if (key !== 'Escape' || !menu.open) return;
      menu.open = false;
      menu.querySelector('summary')?.focus();
    });
  }

  const me = /** @type {HTMLAnchorElement | null} */ (root.querySelector('[data-login]'));
  const login = me?.dataset.login;
  const word = me?.querySelector('span');
  if (!me || !login || !word) return;
  const show = (/** @type {{ signedIn: boolean, name: string | null }} */ { signedIn, name }) => {
    if ('quiet' in me.dataset) me.hidden = !signedIn;
    // The name is put in as text, never as HTML.
    word.textContent = signedIn ? name?.split(' ')[0] || 'Your account' : 'Sign in';
    if (signedIn) me.setAttribute('aria-label', name ? `Your account, ${name}` : 'Your account');
    else me.removeAttribute('aria-label');
    // The login sends people back only to a page of a project it knows.
    me.href = signedIn
      ? new URL('/dashboard/', login).href
      : `${login}/?next=${encodeURIComponent(location.href.split('#')[0] ?? '')}`;
  };
  show({ signedIn: false, name: null });
  // Asked once the page is there, so it never waits for this.
  const ask = () =>
    fetch(new URL('/api/v1/auth/who/', login), {
      credentials: 'include',
      signal: AbortSignal.timeout(8000),
    })
      .then((answer) => (answer.ok ? answer.json() : Promise.reject(new Error())))
      .then(show)
      .catch(() => {});
  if (document.readyState === 'complete') ask();
  else addEventListener('load', ask);
}
