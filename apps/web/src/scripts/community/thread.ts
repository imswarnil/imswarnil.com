/** The order comments are shown in, kept apart from the page so that it can be tested. */
import type { Comment } from './client';

export interface Thread<T extends Comment> {
  comment: T;
  answers: T[];
}

/**
 * Newest first, and the answers under each in the order they were given. An answer whose comment
 * is not in the list (it is on an older page, or hidden) stands by itself. The same comment twice
 * counts once: the later one in the list wins.
 */
export function threads<T extends Comment>(comments: T[]): Thread<T>[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const found = new Map<string, Thread<T>>();
  const answers: T[] = [];
  const oldestFirst = [...byId.values()].sort((a, b) => a.at.localeCompare(b.at));
  for (const comment of oldestFirst)
    if (comment.parent && byId.has(comment.parent)) answers.push(comment);
    else found.set(comment.id, { comment, answers: [] });
  for (const answer of answers) found.get(answer.parent!)?.answers.push(answer);
  return [...found.values()].reverse();
}

/** "13 Nov", or "13 Nov 2025" when it was another year. Never "3 hours ago". */
export function dayOf(at: string, now = new Date()): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  }).format(date);
}
