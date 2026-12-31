/** Comments, and the guestbook: read, write, answer. Every word from the API is put in as text. */
import { busy } from '../busy';
import { type Comment, community, type Me, type OwnComment } from './client';
import { fields, refuse } from './form';
import { dayOf, threads } from './thread';

type Shown = Comment & Partial<Pick<OwnComment, 'state'>>;

export async function start(part: HTMLElement) {
  const { api: base, page, login = '', nothing = '' } = part.dataset;
  const find = <T extends HTMLElement = HTMLElement>(name: string) => {
    const found = part.querySelector<T>(`[data-${name}]`);
    if (!found) throw new Error(`no [data-${name}]`);
    return found;
  };
  const form = part.querySelector('form')!;
  const model = part.querySelector('template')!;
  const [list, status, reading, wrong] = ['list', 'status', 'reading', 'wrong'].map((n) => find(n));
  const older = find<HTMLButtonElement>('older');
  const answering = find('answering');
  const home = find('form-home');
  if (!base || !page || !list || !status || !reading || !wrong) return;

  const api = community(base, login);
  const field = (name: string) =>
    form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement;
  let all: Comment[] = [];
  let mine: OwnComment[] = [];
  let next: string | null = null;
  let me: Me | null | 'away' = null;
  let read = false;

  const item = (comment: Shown, small: boolean): HTMLElement => {
    const made = (model.content.cloneNode(true) as DocumentFragment).querySelector('li')!;
    const inside = (name: string) => made.querySelector<HTMLElement>(`[data-${name}]`)!;
    const waits = comment.state === 'waiting';
    made.id = comment.anchor;
    made.toggleAttribute('data-held', waits);
    inside('face').textContent = [...comment.name][0]?.toUpperCase() ?? '';
    inside('face').classList.toggle('sw-face-sm', small);
    inside('name').textContent = comment.name;
    const time = made.querySelector('time')!;
    time.dateTime = comment.at;
    time.textContent = dayOf(comment.at);
    (waits ? time : inside('held-says')).remove();
    // An answer with nothing above it. While there are older ones to fetch, it may still turn up.
    const orphan = inside('orphan');
    if (!comment.parent || [...all, ...mine].some(({ id }) => id === comment.parent))
      orphan.remove();
    else orphan.textContent = next ? 'Answers an older comment' : 'Answers a deleted comment';
    inside('says').replaceChildren(
      ...comment.text.split(/\n{2,}/).map((words) => {
        const line = document.createElement('p');
        line.textContent = words;
        return line;
      }),
    );

    const reply = inside('reply');
    const remove = inside('delete');
    for (const name of made.querySelectorAll('[data-whose]')) name.textContent = comment.name;
    // An answer has no answers of its own, and one that waits cannot be answered yet.
    if (me && me !== 'away' && !waits && !comment.parent)
      reply.addEventListener('click', () => answer(comment, made));
    else reply.remove();
    if (mine.some(({ id }) => id === comment.id)) {
      const word = remove.querySelector('[data-word]')!;
      let sure = false;
      remove.addEventListener('click', async () => {
        if (!sure) {
          sure = true;
          word.textContent = 'Yes, delete it';
          return;
        }
        const gone = await api.remove(page, comment.id);
        if (!gone.ok && gone.error !== 'gone') {
          status.textContent = 'That was not deleted. Try again later.';
          return;
        }
        all = all.filter(({ id }) => id !== comment.id);
        mine = mine.filter(({ id }) => id !== comment.id);
        show();
        status.textContent = 'Deleted.';
      });
    } else remove.remove();
    const acts = inside('acts');
    if (!acts.childElementCount) acts.remove();
    return made;
  };

  const show = () => {
    backHome();
    // What this person sent and is not let through yet: only they see it. And what was let through
    // a moment ago: the list everybody gets is kept for a while on its way, so it can be behind.
    const oldest = next ? (all.at(-1)?.id ?? '') : '';
    const own = mine.filter(
      ({ id, state }) => state === 'waiting' || (state === 'shown' && id > oldest),
    );
    const shown = threads<Shown>([...all, ...own]);
    list.replaceChildren(
      ...shown.map(({ comment, answers }) => {
        const made = item(comment, Boolean(comment.parent));
        if (answers.length) {
          const inner = document.createElement('ul');
          inner.className = 'sw-comments';
          inner.append(...answers.map((each) => item(each, true)));
          made.lastElementChild!.append(inner);
        }
        return made;
      }),
    );
    older.hidden = !next;
    reading.textContent = read && !shown.length ? nothing : '';
  };

  /** The one form moves under the comment it answers, and back. */
  function answer(comment: Comment, made: HTMLElement) {
    field('parent').value = comment.id;
    answering.querySelector('[data-who]')!.textContent = comment.name;
    answering.hidden = false;
    made.querySelector('[data-acts]')!.after(form);
    field('text').focus();
  }
  function backHome() {
    field('parent').value = '';
    answering.hidden = true;
    if (form.parentElement !== home) home.append(form);
  }
  answering.querySelector('button')!.addEventListener('click', () => {
    const from = form.closest('li');
    backHome();
    from?.querySelector<HTMLElement>('[data-reply]')?.focus();
  });

  const load = async (after: string | null) => {
    wrong.hidden = true;
    reading.textContent = 'Reading.';
    const found = await api.comments(page, after ?? undefined);
    reading.textContent = '';
    if (!found.ok) {
      wrong.hidden = false;
      return;
    }
    read = true;
    all = after ? [...all, ...found.comments] : found.comments;
    next = found.next;
    show();
  };
  wrong.querySelector('button')!.addEventListener('click', () => load(next));
  older.addEventListener('click', () => load(next));

  let sending = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    sending = true;
    refuse(form, status, null);
    status.textContent = 'Sending.';
    const rest = busy(event.submitter);
    const sent = await api.comment(fields(form));
    sending = false;
    rest();
    if (!sent.ok) return refuse(form, status, sent.error);
    field('text').value = '';
    mine = [...mine, sent.comment];
    show();
    status.textContent = 'Sent. It shows here for everybody once I have read it.';
  });

  // Back to this very page after signing in, also on staging and on this computer.
  const back = encodeURIComponent(`${location.origin}${location.pathname}#comments`);
  for (const link of part.querySelectorAll<HTMLAnchorElement>('[data-next]'))
    link.search = `?next=${back}`;
  me = login ? await api.me(page) : null;
  if (me === 'away')
    status.textContent =
      'Writing is not possible right now: this part of the site is not answering.';
  else if (me === null) find('signed-out').hidden = false;
  else {
    mine = me.comments;
    if (me.name) field('name').value = me.name;
    part.dataset.ready = '';
  }
  await load(null);
  // Somebody came from an email about one of these: the page had nothing to go to until now.
  if (location.hash.startsWith('#comment-'))
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
