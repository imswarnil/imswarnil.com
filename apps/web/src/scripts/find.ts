/** Finding: which entries answer a few words, best first. No page and no network, so it can be tested. */
export interface Entry {
  /** Title, line, address, kind, and more words to look in. */
  t: string;
  l: string;
  u: string;
  k: string;
  w?: string;
}

export const flat = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const words = (text: string) => flat(text).match(/[\p{L}\p{N}+#]+/gu) ?? [];

/** One letter wrong, missing, too many, or two changed places. */
export function close(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const [x, y] = [a.slice(i), b.slice(i)];
  return (
    x.slice(1) === y ||
    x === y.slice(1) ||
    x.slice(1) === y.slice(1) ||
    (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
  );
}

/** How well one asked word fits an entry: 0 when it does not. */
function fits(asked: string, title: string[], line: string[], more: string[], loose: boolean) {
  if (title.includes(asked)) return 12;
  if (title.some((word) => word.startsWith(asked))) return 9;
  if (loose) {
    // Typed wrong: the start of a word is compared, since the end may not be typed yet.
    const near = (word: string) => close(asked, word) || close(asked, word.slice(0, asked.length));
    return asked.length < 4 ? 0 : title.some(near) ? 5 : [...line, ...more].some(near) ? 1 : 0;
  }
  if (line.some((word) => word.startsWith(asked))) return 4;
  if (more.some((word) => word.startsWith(asked))) return 2;
  return asked.length > 2 && title.some((word) => word.includes(asked)) ? 3 : 0;
}

export function find(entries: Entry[], query: string, most = 8): Entry[] {
  const asked = words(query);
  if (!asked.length) return [];
  const look = (loose: boolean) =>
    entries
      .map((entry, at) => {
        const title = words(entry.t);
        const [line, more] = [words(`${entry.l} ${entry.k}`), words(entry.w ?? '')];
        let score = flat(entry.t).startsWith(flat(query).trim()) ? 6 : 0;
        for (const word of asked) {
          const one =
            fits(word, title, line, more, false) ||
            (loose ? fits(word, title, line, more, true) : 0);
          if (!one) return { entry, at, score: 0 };
          score += one;
        }
        return { entry, at, score };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || a.at - b.at)
      .slice(0, most)
      .map(({ entry }) => entry);
  const exact = look(false);
  return exact.length ? exact : look(true);
}
