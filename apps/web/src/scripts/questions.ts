/**
 * The questions of a lesson. Each says at once whether it was right, and why. Nothing is sent and nothing is
 * kept. Without this script the answers stand under the questions (edge/lesson.js).
 */
import { note } from './note';

const all = document.querySelectorAll<HTMLElement>('[data-quiz] > fieldset');
for (const one of all) {
  const says = one.querySelector<HTMLElement>('[data-why]');
  const look = one.querySelector<HTMLButtonElement>('[data-look]');
  if (look) look.hidden = false;
  /** Said in words, and the mark beside it is only for the eye. */
  const tell = (right: boolean, wrong = 'Not that one. Try again.') => {
    one.dataset.said = right ? 'yes' : 'no';
    says!.textContent = right ? `Right. ${says!.dataset.why}`.trim() : wrong;
    note('question_answered', { right });
  };

  // One right answer, or true and false: choosing is answering.
  if (one.dataset.right !== undefined)
    one.addEventListener('change', (event) =>
      tell((event.target as HTMLInputElement).value === one.dataset.right),
    );

  // Several: how many are still wrong, never which.
  if (one.dataset.rights !== undefined) {
    const rights = new Set(one.dataset.rights.split(' '));
    const boxes = [...one.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    look!.addEventListener('click', () => {
      const ticked = boxes.filter(({ checked }) => checked);
      const good = ticked.filter(({ value }) => rights.has(value)).length;
      const extra = ticked.length - good;
      const less = rights.size - good;
      tell(
        !extra && !less,
        !ticked.length
          ? 'Tick the ones you think are right.'
          : extra
            ? `${extra === 1 ? 'One of them is' : `${extra} of them are`} not right. Try again.`
            : `So far so good. ${less === 1 ? 'One is' : `${less} are`} missing.`,
      );
    });
  }

  // In order: up and down with a press, so that a finger and a keyboard do the same.
  if (one.dataset.order !== undefined) {
    const list = one.querySelector('ol')!;
    const rows = () => [...list.children] as HTMLElement[];
    const ends = () => {
      for (const [i, row] of rows().entries())
        for (const press of row.querySelectorAll<HTMLButtonElement>('[data-way]')) {
          press.hidden = false;
          press.disabled = press.dataset.way === 'up' ? !i : i === list.children.length - 1;
        }
    };
    list.addEventListener('click', ({ target }) => {
      const press = (target as Element).closest<HTMLButtonElement>('[data-way]');
      const row = press?.closest('li');
      if (!press || !row) return;
      if (press.dataset.way === 'up') row.previousElementSibling?.before(row);
      else row.nextElementSibling?.after(row);
      ends();
      // The one that was pressed may be at the end now, and takes no presses there.
      (press.disabled
        ? row.querySelector<HTMLButtonElement>('[data-way]:enabled')
        : press
      )?.focus();
      says!.textContent = `Now number ${rows().indexOf(row) + 1}.`;
      delete one.dataset.said;
    });
    ends();
    look!.addEventListener('click', () => {
      const good = rows().filter((row, i) => row.dataset.nth === String(i)).length;
      tell(
        good === list.children.length,
        good
          ? `${good} of ${list.children.length} stand in the right place. Try again.`
          : 'None of them stands in the right place yet. Try again.',
      );
    });
  }

  // A few words: theirs first, then a good answer beside it. Nobody can mark that but themselves.
  if (one.dataset.short !== undefined) {
    const mine = one.querySelector<HTMLTextAreaElement>('[data-mine]')!;
    const model = one.querySelector<HTMLElement>('[data-model]')!;
    mine.hidden = false;
    model.hidden = true;
    model.tabIndex = -1;
    look!.addEventListener('click', () => {
      if (!mine.value.trim()) return mine.focus();
      model.hidden = false;
      model.focus();
      note('question_answered', { short: true });
    });
  }
}
