/**
 * A button that shows it works: a ring takes the place of its icon, so it keeps its size. Gives
 * back what takes the ring away again.
 */
export function busy(button: Element | null): () => void {
  if (!button || button.hasAttribute('aria-busy')) return () => {};
  const ring = document.createElement('span');
  ring.className = 'sw-loader sw-loader-sm';
  ring.setAttribute('aria-hidden', 'true');
  const icon = button.querySelector('svg');
  if (icon) icon.replaceWith(ring);
  else button.prepend(ring);
  button.setAttribute('aria-busy', 'true');
  return () => {
    if (icon) ring.replaceWith(icon);
    else ring.remove();
    button.removeAttribute('aria-busy');
  };
}
