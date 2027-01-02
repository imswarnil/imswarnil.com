/**
 * The bar across the top, written once. This site puts it into its pages when it is built
 * (layouts/Base.astro); every other project gets the same from /nav/v1.js (pages/nav/v1.js.ts).
 * The places are "bar" in site.json. What it does when pressed is wire.js.
 */
import { DRAWINGS, type IconName } from '../icons.ts';

export interface Place {
  name: string;
  /** A path on this site, or a full address. */
  path: string;
  icon: IconName;
  /** Pages that belong to it and are not under its address. */
  also?: string[];
}

export const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (name: IconName, size = '') =>
  `<svg class="sw-icon${size && ` sw-icon-${size}`}${name.startsWith('brand-') ? ' sw-brand' : ''}" viewBox="0 0 24 24" aria-hidden="true">${DRAWINGS[name]}</svg>`;

export function barHtml(
  places: Place[],
  {
    login,
    current,
    search = false,
  }: {
    login?: string | undefined;
    current?: string | undefined;
    /** Only this site has the window that the button opens (components/Search.astro). */
    search?: boolean;
  } = {},
): string {
  /** The page itself, a page under it, or one that belongs to it. */
  const here = ({ path, also = [] }: Place) =>
    path === current
      ? 'page'
      : also.includes(current ?? '') || (path !== '/' && current?.startsWith(path))
        ? 'true'
        : '';
  const links = (size = '') =>
    places
      .map((place) => {
        const now = here(place);
        return `<a href="${escapeHtml(place.path)}" data-bar-place="${escapeHtml(place.path)}" data-name="${escapeHtml(place.name)}"${now && ` aria-current="${now}"`}>${icon(place.icon, size)}${escapeHtml(place.name)}</a>`;
      })
      .join('');
  return [
    '<header class="sw-bar"><div class="sw-wrap sw-bar-in">',
    '<a class="sw-mark" href="/" aria-label="Swarnil Singhai, first page"><span class="sw-mark-tile"></span><span class="sw-mark-word">Swarnil Singhai</span></a>',
    `<nav class="sw-nav" aria-label="Main">${links('sm')}</nav>`,
    '<div class="sw-bar-end">',
    search
      ? `<button class="sw-bar-btn" type="button" aria-label="Search" aria-keyshortcuts="/ Control+K Meta+K" data-search hidden>${icon('search')}</button>`
      : '',
    `<button class="sw-bar-btn" type="button" aria-label="Light or dark" data-sw-theme-toggle>${icon('contrast')}</button>`,
    // Nobody has to answer for this to work: it is a link to the login until a name is known.
    login
      ? [
          `<a class="sw-bar-btn" href="${escapeHtml(login)}/" aria-label="Sign in" data-login="${escapeHtml(login)}">${icon('account')}</a>`,
          '<details class="sw-menu sw-menu-end" data-sw-menu data-me hidden>',
          '<summary class="sw-bar-btn" aria-label="Your account"><span class="sw-face sw-face-sm" aria-hidden="true" data-letter></span></summary>',
          `<div class="sw-menu-panel"><a href="${escapeHtml(new URL('/dashboard/', login).href)}">${icon('gauge')}Dashboard</a><a href="${escapeHtml(new URL('/dashboard/#profile', login).href)}">${icon('person')}Profile</a>`,
          `<hr><button type="button" data-leave>${icon('leave')}Sign out</button></div></details>`,
        ].join('')
      : '',
    `<details class="sw-menu sw-menu-end sw-bar-menu" data-sw-menu><summary class="sw-bar-btn" aria-label="Menu">${icon('menu')}${icon('close')}</summary>`,
    `<div class="sw-menu-panel sw-bar-sheet"><nav class="sw-bar-places" aria-label="Every place">${links()}</nav><div class="sw-bar-asks"><a class="sw-btn sw-btn-main sw-btn-full" href="https://www.youtube.com/@swarnilsinghai?sub_confirmation=1">${icon('bell', 'sm')}Subscribe</a></div></div></details>`,
    '</div></div></header>',
  ].join('');
}
