/**
 * The search window (components/Search.astro). The list is asked for when the button is pointed at
 * or the window opens, once a page; everything after that happens here, with each letter.
 */
import { type Entry, find, flat, words } from './find';

const KINDS = [
  'Page',
  'Video',
  'Course',
  'Lesson',
  'Project',
  'Post',
  'Answer',
  'Travel',
  'Letter',
];
const box = document.querySelector<HTMLDialogElement>('#search')!;
const button = document.querySelector<HTMLButtonElement>('[data-search]')!;
const field = box.querySelector('input')!;
const found = box.querySelector<HTMLElement>('[data-search-found]')!;
const says = box.querySelector<HTMLElement>('[data-search-says]')!;
const icons = box.querySelector<HTMLTemplateElement>('[data-search-icons]')!.content.children;

let list: Entry[] | undefined;
let asking: Promise<void> | undefined;
const load = () =>
  (asking ??= fetch('/search.json')
    .then(async (answer) => {
      if (!answer.ok) throw new Error(String(answer.status));
      list = await answer.json();
    })
    .catch(() => {
      asking = undefined;
      if (box.open) says.textContent = 'The search is not answering. Try again in a moment.';
    }));

const make = (tag: string, look: string, ...inside: (Node | string)[]) => {
  const one = document.createElement(tag);
  one.className = look;
  one.append(...inside);
  return one;
};
/** The title with the asked words marked. */
function marked(title: string, asked: string[]) {
  const name = make('span', 'sw-row-name');
  for (const part of title.split(/([\p{L}\p{N}+#]+)/u)) {
    const word = asked.find((one) => flat(part).startsWith(one));
    if (!word) name.append(part);
    else name.append(make('mark', '', part.slice(0, word.length)), part.slice(word.length));
  }
  return name;
}
function row(entry: Entry, asked: string[]) {
  const link = make('a', 'sw-row') as HTMLAnchorElement;
  link.href = entry.u;
  const tile = make('span', 'sw-tile sw-tile-sm');
  tile.append(icons[Math.max(0, KINDS.indexOf(entry.k))]!.cloneNode(true));
  const text = make('span', 'sw-row-text', marked(entry.t, asked));
  if (entry.l) text.append(make('span', 'sw-row-line', entry.l));
  link.append(tile, text, make('span', 'sw-row-end', entry.k));
  return make('li', '', link);
}

function show() {
  const query = field.value.trim();
  if (!list) return;
  const asked = words(query);
  const some = query
    ? find(list, query)
    : list.filter(({ k }) => k === 'Course' || k === 'Post').slice(0, 5);
  found.replaceChildren();
  if (some.length) {
    const rows = make('ul', 'sw-rows sw-rows-tight');
    rows.append(...some.map((entry) => row(entry, asked)));
    found.append(rows);
  }
  found.scrollTop = 0;
  says.textContent = !query
    ? ''
    : some.length
      ? `${some.length} found`
      : `Nothing here about “${query}”. Try another word.`;
}

async function open() {
  if (box.open) return;
  box.showModal();
  field.select();
  await load();
  show();
}

button.hidden = false;
button.addEventListener('pointerenter', load, { once: true });
button.addEventListener('focus', load, { once: true });
button.addEventListener('click', open);
box.querySelector('[data-search-close]')!.addEventListener('click', () => box.close());
box.addEventListener('click', (event) => {
  if (event.target === box) box.close();
  // An address on this very page would leave the window standing over it.
  if ((event.target as Element).closest('a')) {
    document.dispatchEvent(
      new CustomEvent('sw-note', {
        detail: { name: 'search_opened', words: words(field.value).length },
      }),
    );
    box.close();
  }
});
field.addEventListener('input', () => (list ? show() : load().then(show)));
box.addEventListener('keydown', (event) => {
  const links = [...found.querySelectorAll('a')];
  const at = links.indexOf(document.activeElement as HTMLAnchorElement);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!links.length) return;
    event.preventDefault();
    const next = at + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) field.focus();
    else links[Math.min(next, links.length - 1)]!.focus();
  } else if (event.key === 'Enter' && event.target === field) {
    event.preventDefault();
    links[0]?.click();
  }
});
document.addEventListener('keydown', (event) => {
  const writing = (event.target as Element).closest?.('input, textarea, select, [contenteditable]');
  const quick = event.key === '/' && !writing && !event.metaKey && !event.ctrlKey && !event.altKey;
  if (!quick && !(event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey))) return;
  event.preventDefault();
  open();
});
