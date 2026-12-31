/** Said to the counting, if there is any: src/counting/posthog.ts. */
export const note = (name: string, facts: Record<string, unknown> = {}) =>
  document.dispatchEvent(new CustomEvent('sw-note', { detail: { name, ...facts } }));
