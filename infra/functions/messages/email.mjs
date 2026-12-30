/**
 * The emails to people on the list: a journey, a new video, a new post. One step from the table and
 * the thing it is about go in, the finished email comes out, in the look of newsletter/email.mjs.
 */
import { letter } from '../newsletter/email.mjs';
import { oneLine } from './youtube.mjs';

/**
 * What an announcement is about.
 * @typedef {{ title: string, excerpt?: string, url: string }} About
 */

/**
 * Where a button goes, or null when it is not a place an email may send people to.
 * {video} and {post} are the thing the email is about.
 * @param {string} url @param {string} site @param {string} [about]
 */
export function destination(url, site, about) {
  const itself = url === '{video}' || url === '{post}';
  const whole = itself ? (about ?? '') : /^\/(?!\/)/.test(url) ? `${site}${url}` : url;
  if (whole.length > 1024 || !URL.canParse(whole)) return null;
  const { protocol, username, password, href } = new URL(whole);
  return protocol === 'https:' && username === '' && password === '' ? href : null;
}

/** In one go, so that a title with {excerpt} in it stays as it is. @param {string} text @param {About} [about] */
const fill = (text, about) =>
  about
    ? text.replace(/\{(title|excerpt)\}/g, (_, name) =>
        name === 'title' ? about.title : (about.excerpt ?? ''),
      )
    : text;

/**
 * @param {{ step: import('./defaults.mjs').Step, about?: About, link: string | null, leave: string }} input
 *   link: where the button goes. leave: the address that takes this one reader off the list
 * @param {import('../newsletter/email.mjs').Sender} sender
 */
export const listEmail = ({ step, about, link, leave }, sender) =>
  letter(
    {
      kind: 'list',
      subject: oneLine(fill(step.subject, about), 150),
      opening: fill(step.opening, about),
      // A post without an excerpt leaves no empty paragraph.
      lines: step.lines.map((line) => fill(line, about)).filter((line) => line.trim() !== ''),
      button: link ? { text: step.buttonText, url: link } : null,
      leave,
    },
    sender,
  );
