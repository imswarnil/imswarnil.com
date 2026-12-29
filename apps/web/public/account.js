// The account pages and the admin panel (src/layouts/Panel.astro).
// Everything from the server is put on the page as text, never as HTML.
(() => {
  const panel = document.querySelector('[data-panel]');
  if (!panel) return;
  const find = (selector) => panel.querySelector(selector);
  const page = panel.dataset.panel;
  const status = find('[data-status]');
  const say = (words) => {
    status.textContent = words;
  };
  const WORDS = {
    wrong: 'The address or the password is not right.',
    code: 'That code is not right, or it is too old.',
    password: 'Choose a longer password: at least 12 characters.',
    unconfirmed: 'This address is not confirmed yet. Make the account again to get a new code.',
    slow: 'Too many tries. Wait a few minutes.',
    failed: 'That did not work. Try again later.',
  };
  // Kept between the steps of one page, and nowhere else.
  const kept = {};

  const ask = async (path, data) => {
    const [route, query = ''] = path.split('?');
    const answer = await fetch(`/api/v1/${route}/${query && `?${query}`}`, {
      method: data ? 'POST' : 'GET',
      headers: data ? { 'content-type': 'application/json' } : {},
      body: data && JSON.stringify(data),
    });
    return answer.json();
  };
  const next = (name) => {
    for (const form of panel.querySelectorAll('[data-form]'))
      form.hidden = form.dataset.form !== name;
    find(`[data-form="${name}"] input`).focus();
  };

  const done = {
    login: (answer) => {
      if (answer.next !== 'code') return location.assign('/account/');
      kept.session = answer.session;
      next('login-code');
      return say('One more step.');
    },
    'login-code': () => location.assign('/account/'),
    signup: async (_answer, data) => {
      next('confirm');
      say('A code is on its way to your address. If you had an account already, log in instead.');
      if (data.newsletter)
        await fetch('/api/v1/subscribe/', {
          method: 'POST',
          body: new URLSearchParams({ email: data.email }),
        });
    },
    confirm: () => location.assign('/login/'),
    forgot: () => {
      next('reset');
      say('If there is an account with this address, a code is on its way.');
    },
    reset: () => location.assign('/login/'),
    'second-step': () => location.reload(),
  };

  for (const form of panel.querySelectorAll('[data-form]')) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const name = form.dataset.form;
      const button = form.querySelector('[type="submit"]');
      const data = Object.fromEntries(new FormData(form));
      if (data.email) kept.email = data.email;
      button.disabled = true;
      say('');
      try {
        const answer = await ask(`auth/${name}`, { ...kept, ...data });
        if (answer.ok) await done[name](answer, data);
        else say(WORDS[answer.error] ?? WORDS.failed);
      } catch {
        say(WORDS.failed);
      }
      button.disabled = false;
    });
  }

  const showPeople = async (from) => {
    const answer = await ask(from ? `admin/people?next=${from}` : 'admin/people');
    if (!answer.ok) {
      if (answer.error === 'second-step')
        say('Add an authenticator app on your account page first.');
      else say('There is nothing here for you.');
      return;
    }
    const rows = find('[data-people]');
    for (const person of answer.people) {
      const row = rows.insertRow();
      row.insertCell().textContent = person.email;
      row.insertCell().textContent = person.createdAt.slice(0, 10);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'sw-btn';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${person.email}`);
      // Two presses: there is no way back.
      remove.addEventListener('click', async () => {
        if (remove.textContent === 'Remove') {
          remove.textContent = 'Press again';
          return;
        }
        remove.disabled = true;
        const result = await ask('admin/people/remove', { id: person.id }).catch(() => ({}));
        if (result.ok) row.remove();
        else say(WORDS.failed);
      });
      row.insertCell().append(remove);
    }
    find('[data-count]').textContent = `${rows.rows.length} shown`;
    find('[data-signed-in]').hidden = false;
    kept.next = answer.next;
    find('[data-press="more"]').hidden = !answer.next;
  };

  const pressed = {
    resend: async () => {
      const answer = await ask('auth/resend', { email: kept.email });
      say(answer.ok ? 'Sent again.' : (WORDS[answer.error] ?? WORDS.failed));
    },
    logout: async () => {
      await ask('auth/logout', {});
      location.assign('/');
    },
    'second-step': async () => {
      const answer = await ask('auth/second-step', {});
      if (!answer.ok) return say(WORDS.failed);
      find('[data-key]').textContent = answer.key;
      return next('second-step');
    },
    more: () => showPeople(kept.next),
  };
  for (const button of panel.querySelectorAll('[data-press]')) {
    button.addEventListener('click', () =>
      pressed[button.dataset.press]().catch(() => say(WORDS.failed)),
    );
  }

  const open = async () => {
    if (page !== '/account/' && page !== '/admin/') return;
    const me = await ask('auth/me');
    if (!me.ok) return location.replace('/login/');
    if (page === '/admin/') return showPeople();
    say(`You are logged in as ${me.email}.`);
    find('[data-signed-in]').hidden = false;
    find('[data-admin]').hidden = !(me.admin && me.secondStep);
    find('[data-press="second-step"]').hidden = me.secondStep;
  };
  open().catch(() => say(WORDS.failed));
})();
