// The bar on a site that is not imswarnil.com: https://imswarnil.com/nav/v1.js
// One line does it:  <script src="https://imswarnil.com/nav/v1.js" defer></script>
// It stands first in the page, or where <swarnil-bar></swarnil-bar> is written. It lives in a shadow
// root, so no rule of the page reaches it and none of its own gets out. How to use it: README.md.
const script = /** @type {HTMLScriptElement} */ (document.currentScript);
const home = new URL(script.src).origin;
const page = document.documentElement;
if (!page.hasAttribute('data-sw-theme'))
  try {
    const kept = localStorage.getItem('sw-theme');
    if (kept === 'light' || kept === 'dark') page.setAttribute('data-sw-theme', kept);
  } catch {
    // Storage is off: the reader's own setting decides.
  }

// A page may refuse HTML made by a script. This HTML is written when the site is built and holds
// nothing of the page's or the reader's, so it is vouched for here.
const vouch = /** @type {any} */ (globalThis).trustedTypes?.createPolicy('swarnil-bar', {
  createHTML: (/** @type {string} */ html) => html,
});

class SwarnilBar extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS_TEXT);
    root.adoptedStyleSheets = [sheet];
    const html = `<div class="root"><a class="sw-skip" href="#">Skip the bar</a></div>${HTML_TEXT}`;
    root.innerHTML = vouch?.createHTML(html) ?? html;
    const parts = /** @type {HTMLElement[]} */ ([...root.children]);

    for (const link of /** @type {NodeListOf<HTMLAnchorElement>} */ (
      root.querySelectorAll('a[href^="/"]')
    ))
      link.href = home + link.getAttribute('href');
    // Where this is: the place named on the script line, the project's own address, or a project.
    const here =
      script.dataset.here ??
      PLACES.find(({ path }) => path.startsWith(`${location.origin}/`))?.name ??
      (PROJECTS.includes(location.origin) ? 'Projects' : '');
    for (const place of /** @type {NodeListOf<HTMLElement>} */ (
      root.querySelectorAll('[data-bar-place]')
    ))
      if (place.dataset.name === here) place.setAttribute('aria-current', 'true');
    // The page itself, in the menus.
    for (const link of /** @type {NodeListOf<HTMLAnchorElement>} */ (
      root.querySelectorAll('nav a')
    ))
      if (link.href === location.origin + location.pathname)
        link.setAttribute('aria-current', 'page');

    const theme = () => {
      const now = page.getAttribute('data-sw-theme');
      for (const part of parts)
        if (now) part.setAttribute('data-sw-theme', now);
        else part.removeAttribute('data-sw-theme');
    };
    theme();
    new MutationObserver(theme).observe(page, { attributeFilter: ['data-sw-theme'] });
    if (script.dataset.theme === 'off') root.querySelector('[data-sw-theme-toggle]')?.remove();

    root.querySelector('.sw-skip')?.addEventListener('click', (event) => {
      event.preventDefault();
      const to = document.querySelector('main') ?? this.nextElementSibling;
      if (!(to instanceof HTMLElement)) return;
      if (to.tabIndex < 0) to.tabIndex = -1;
      to.focus();
    });
    wire(root);
  }
}
if (!customElements.get('swarnil-bar')) {
  customElements.define('swarnil-bar', SwarnilBar);
  if (!document.querySelector('swarnil-bar'))
    document.body.prepend(document.createElement('swarnil-bar'));
}
