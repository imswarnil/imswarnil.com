/** The contact form and the feedback box, sent without leaving the page. */
import { busy } from '../busy';
import { community, type ErrorCode, WORDS } from './client';

/** What a form holds, with the fields nobody filled in left out. */
export const fields = (form: HTMLFormElement): Record<string, string> =>
  Object.fromEntries(
    [...new FormData(form)].flatMap(([name, value]) =>
      typeof value === 'string' && value.trim() ? [[name, value.trim()]] : [],
    ),
  );

/** Says what is wrong under the field it belongs to, or beside the button when it is no field's. */
export function refuse(form: HTMLFormElement, status: HTMLElement, error: ErrorCode | null) {
  for (const line of form.querySelectorAll<HTMLElement>('[data-error]')) {
    const mine = line.dataset.error === error;
    const field = form.elements.namedItem(line.dataset.error ?? '');
    line.hidden = !mine;
    if (!(field instanceof HTMLElement)) continue;
    field.toggleAttribute('aria-invalid', false);
    if (!mine) continue;
    field.setAttribute('aria-invalid', 'true');
    line.querySelector('span')!.textContent = WORDS[error!];
    field.focus();
    status.textContent = '';
    return;
  }
  status.textContent = error ? WORDS[error] : '';
}

export async function start(part: HTMLElement) {
  const form = part.querySelector('form');
  const status = part.querySelector<HTMLElement>('[data-status]');
  const done = part.querySelector<HTMLElement>('[data-done]');
  const { send: what, api: base } = part.dataset;
  if (!form || !status || !done || !base || (what !== 'contact' && what !== 'feedback')) return;
  const api = community(base);
  let sending = false;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    sending = true;
    refuse(form, status, null);
    status.textContent = 'Sending.';
    const rest = busy(event.submitter);
    const answer = await api.send(what, fields(form));
    sending = false;
    rest();
    if (!answer.ok) return refuse(form, status, answer.error);
    form.hidden = true;
    done.hidden = false;
    done.focus();
  });
}
