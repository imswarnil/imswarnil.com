/**
 * What a course does in the browser: play the video, answer the questions, and remember which
 * lessons are done. The last is kept in this browser and sent nowhere.
 */
const KEY = 'isw-lessons';
/** Said to the counting, if there is any: src/counting/posthog.ts. */
const note = (name: string, facts: Record<string, unknown> = {}) =>
  document.dispatchEvent(new CustomEvent('sw-note', { detail: { name, ...facts } }));
const course = document.querySelector<HTMLElement>('[data-course]');

// ---- the video: YouTube's player comes when play is pressed, and not before
for (const play of document.querySelectorAll<HTMLAnchorElement>('[data-youtube]'))
  play.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const frame = document.createElement('iframe');
    frame.src = `https://www.youtube-nocookie.com/embed/${play.dataset.youtube}?autoplay=1&rel=0`;
    frame.title = play.dataset.title ?? '';
    frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    frame.allowFullscreen = true;
    const player = play.parentElement!;
    player.dataset.swPlaying = '';
    player.append(frame);
    frame.focus();
    note('video_played', { video: play.dataset.youtube });
  });

// ---- the questions: each says at once whether it was right
for (const one of document.querySelectorAll<HTMLElement>('[data-right]'))
  one.addEventListener('change', (event) => {
    const says = one.querySelector<HTMLElement>('[data-why]')!;
    const right = (event.target as HTMLInputElement).value === one.dataset.right;
    note('question_answered', { right });
    says.textContent = right ? `Right. ${says.dataset.why}` : 'Not that one. Try again.';
  });

// ---- pass it on
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  if (!navigator.clipboard) continue;
  button.hidden = false;
  const words = button.querySelector('span')!;
  const before = words.textContent;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy!);
      words.textContent = 'Copied';
      note('link_copied');
    } catch {
      words.textContent = 'It could not be copied';
    }
    setTimeout(() => (words.textContent = before), 2000);
  });
}

// A folded unit stops counting, so each list says where it starts.
for (const list of document.querySelectorAll<HTMLElement>('[data-from]'))
  list.style.setProperty('--sw-lesson-from', list.dataset.from!);

// ---- what is done
type Done = Record<string, string[]>;
const read = (): Done => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return kept && typeof kept === 'object' ? (kept as Done) : {};
  } catch {
    return {};
  }
};

if (course) {
  const name = course.dataset.course!;
  const lessons = [...course.querySelectorAll<HTMLAnchorElement>('[data-lesson]')];
  const at = course.dataset.at;
  const finish = course.querySelector<HTMLElement>('[data-finish]');
  const button = finish?.querySelector('button');

  const show = () => {
    const kept = read()[name];
    const done = new Set(Array.isArray(kept) ? kept : []);
    let many = 0;
    for (const lesson of lessons) {
      const is = done.has(lesson.dataset.lesson!);
      if (is) many += 1;
      lesson.toggleAttribute('data-done', is);
      lesson.querySelector<HTMLElement>('[data-tick]')!.hidden = !is;
    }
    for (const meter of course.querySelectorAll<HTMLElement>('[data-meter]')) {
      meter.querySelector('.sw-meter-says')!.textContent = `${many} of ${lessons.length} done`;
      meter.querySelector('progress')!.value = many;
    }
    for (const unit of course.querySelectorAll<HTMLElement>('[data-unit-done]')) {
      const all = unit.closest('details')!.querySelectorAll('[data-lesson]');
      const ready = [...all].filter((lesson) => lesson.hasAttribute('data-done')).length;
      unit.textContent = `${ready} of ${all.length} done`;
    }
    const place = course.querySelector<HTMLElement>('[data-place]');
    if (place) place.hidden = !many;
    const next = lessons.findIndex((lesson) => !done.has(lesson.dataset.lesson!));
    const go = course.querySelector<HTMLAnchorElement>('[data-carry-on]');
    if (go && many) {
      go.href = lessons[Math.max(next, 0)]!.href;
      go.querySelector('span')!.textContent =
        next < 0 ? 'Start again' : `Carry on with lesson ${next + 1}`;
    }
    const says = course.querySelector<HTMLElement>('[data-next]');
    if (says) says.textContent = next < 0 ? 'All of it is done' : `Lesson ${next + 1} is next`;
    const end = course.querySelector<HTMLElement>('[data-all-done]');
    if (end) end.hidden = next >= 0;
    if (button && at) {
      const is = done.has(at);
      button.setAttribute('aria-pressed', String(is));
      button.querySelector('span')!.textContent = is ? 'Done' : 'Mark as done';
    }
  };

  button?.addEventListener('click', () => {
    const all = read();
    const kept = Array.isArray(all[name]) ? all[name] : [];
    all[name] = kept.includes(at!) ? kept.filter((one) => one !== at) : [...kept, at!];
    try {
      localStorage.setItem(KEY, JSON.stringify(all));
    } catch {
      // Storage is off: nothing is remembered, and nothing breaks.
    }
    if (all[name].includes(at!)) {
      note('lesson_done', { course: name, lesson: at });
      if (lessons.every(({ dataset }) => all[name]!.includes(dataset.lesson!)))
        note('course_finished', { course: name });
    }
    show();
  });
  if (finish) finish.hidden = false;
  show();
}
