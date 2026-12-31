/**
 * What the components of a text do in the browser (edge/blocks.js). Both read well without this: the code is
 * there, and the places stand under the map by name.
 */
import { note } from './note';

/** Code: a button that copies it. */
class Code extends HTMLElement {
  connectedCallback() {
    const bar = this.querySelector('.b-code-bar');
    const code = this.querySelector('code');
    if (!bar || !code || !navigator.clipboard || bar.querySelector('button')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sw-code-copy';
    button.textContent = 'Copy';
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code.textContent ?? '');
        button.textContent = 'Copied';
        note('code_copied');
      } catch {
        button.textContent = 'It could not be copied';
      }
      setTimeout(() => (button.textContent = 'Copy'), 2000);
    });
    bar.append(button);
  }
}

/** A map: a place and its name show each other. */
class Places extends HTMLElement {
  connectedCallback() {
    const on = (event: Event, is: boolean) => {
      const one = (event.target as Element).closest<HTMLElement | SVGElement>(
        '[data-spot], [data-stop]',
      );
      const i = one?.dataset.spot ?? one?.dataset.stop;
      if (i === undefined) return;
      for (const each of this.querySelectorAll(`[data-spot="${i}"], [data-stop="${i}"]`))
        each.toggleAttribute('data-on', is);
    };
    this.addEventListener('pointerover', (event) => on(event, true));
    this.addEventListener('pointerout', (event) => on(event, false));
  }
}

for (const [name, what] of [
  ['isw-code', Code],
  ['isw-map', Places],
] as const)
  if (!customElements.get(name)) customElements.define(name, what);
