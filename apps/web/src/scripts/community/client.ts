/**
 * Every call the site makes to the community API, and the shape of each question and answer.
 * Nothing else in the site knows a path or a code: when the API differs, change this file. The
 * names of the form fields are the API's too (components/Comments, Contact, Feedback).
 * The other side is infra/functions/community/core.mjs, and this was matched to it on 2026-12-29.
 *
 * Base: COMMUNITY_ENDPOINT, /api/v1/community/. The page hands it over in data-api. What needs a
 * person (mine, and the comments they send and delete) is asked for where the login is, data-login:
 * only that host is sent their session. It passes the question on to the same API.
 *
 *   GET  comments/?page=guestbook&order=new[&after=ID]     what the owner has let through
 *        { ok: true, comments: Comment[], next: string | null }
 *   GET  mine/?page=guestbook                              who is here, and what they wrote there
 *        { ok: true, name: string | null, emails: boolean, comments: (Comment & { state })[] }
 *        { ok: false }                                     nobody is signed in
 *   POST comments/          { page, name, text, parent?, website }      { ok: true, comment }
 *   POST comments/delete/   { page, id }                                { ok: true }
 *   GET  reactions/?page=feedback                          sets no cookie
 *        { ok: true, like: number, dislike: number, yours: Reaction }
 *   POST reactions/         { page, reaction: Reaction }                the same as GET
 *   POST feedback/          { kind: 'feedback' | 'suggestion', text, page?, website }   { ok: true }
 *   POST contact/           { name, email, text, website }              { ok: true }
 *
 * What was refused is { ok: false, error }, with one of the codes in WORDS below. CloudFront turns
 * 403 and 404 into the site's "not found" page, which is read here as "away".
 *
 * "website" is the hidden field: people leave it empty and robots fill it in.
 * "page" is a page's path with no slash at either end; the first page is "home".
 *
 * The same POST paths take a plain form with the same field names, for a browser with no
 * JavaScript. The API then answers with a small page of its own (GET done/?what=...).
 */

export interface Comment {
  /** Its time and a random part: ids sort by time. */
  id: string;
  /** The id of the comment on the page, so that an email can link to it. */
  anchor: string;
  /** ISO 8601, in UTC. */
  at: string;
  name: string;
  /** Plain text. It is put on the page as text, never as HTML. */
  text: string;
  /** The id of the comment this one answers. An answer has no answers of its own. */
  parent: string | null;
}
export interface OwnComment extends Comment {
  state: 'waiting' | 'shown' | 'hidden';
}
export type Reaction = 'like' | 'dislike' | 'none';
export interface Totals {
  like: number;
  dislike: number;
  yours: Reaction;
}

/** What a visitor is told, by the code the API gave. "away" is ours: nothing answered. */
export const WORDS = {
  signin: 'You are signed out. Sign in, then send it again.',
  name: 'Use letters, numbers and spaces, up to 40 of them.',
  email: 'That address is not complete. Look it over.',
  text: 'It is empty or too long. Change it and send it again.',
  parent: 'The comment you are answering is gone.',
  gone: 'That one is gone already.',
  limit: 'That is enough for one day here. Try again tomorrow.',
  failed: 'That was not sent. Your words are still here: try again later.',
  away: 'That was not sent, because this part of the site is not answering. Your words are still here.',
} as const;
export type ErrorCode = keyof typeof WORDS;
export type Answer<T> = ({ ok: true } & T) | { ok: false; error: ErrorCode };

const WAIT_MS = 10_000;

async function call<T>(
  address: string,
  data?: Record<string, string>,
  asPerson = false,
): Promise<Answer<T>> {
  try {
    const response = await fetch(address, {
      method: data ? 'POST' : 'GET',
      headers: data ? { 'content-type': 'application/json' } : {},
      signal: AbortSignal.timeout(WAIT_MS),
      ...(asPerson && { credentials: 'include' as const }),
      ...(data && { body: JSON.stringify(data) }),
    });
    const answer: unknown = await response.json();
    if (answer === null || typeof answer !== 'object' || !('ok' in answer))
      return { ok: false, error: 'away' };
    if (answer.ok === true) return answer as { ok: true } & T;
    const error = 'error' in answer ? String(answer.error) : '';
    return { ok: false, error: Object.hasOwn(WORDS, error) ? (error as ErrorCode) : 'failed' };
  } catch {
    // No answer, or a page where an answer should be: there is no API here.
    return { ok: false, error: 'away' };
  }
}

export interface Me {
  name: string | null;
  comments: OwnComment[];
}

export const community = (base: string, login = '') => {
  const get = <T>(path: string, asked: Record<string, string>) =>
    call<T>(`${base}${path}/?${new URLSearchParams(asked)}`);
  const asPerson = login ? new URL(base, login).href : base;
  return {
    comments: (page: string, after?: string) =>
      get<{ comments: Comment[]; next: string | null }>('comments', {
        page,
        order: 'new',
        ...(after && { after }),
      }),
    /** The person who is signed in, null when nobody is, or "away" when the API cannot say. */
    me: async (page: string): Promise<Me | null | 'away'> => {
      const answer = await call<Me>(
        `${asPerson}mine/?${new URLSearchParams({ page })}`,
        undefined,
        true,
      );
      if (answer.ok) return answer;
      return answer.error === 'away' ? 'away' : null;
    },
    comment: (data: Record<string, string>) =>
      call<{ comment: OwnComment }>(`${asPerson}comments/`, data, true),
    remove: (page: string, id: string) =>
      call<object>(`${asPerson}comments/delete/`, { page, id }, true),
    reactions: (page: string) => get<Totals>('reactions', { page }),
    react: (page: string, reaction: Reaction) =>
      call<Totals>(`${base}reactions/`, { page, reaction }),
    send: (what: 'contact' | 'feedback', data: Record<string, string>) =>
      call<object>(`${base}${what}/`, data),
  };
};
