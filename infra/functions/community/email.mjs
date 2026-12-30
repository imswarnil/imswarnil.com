/**
 * The words of the four emails of the community. Their look is the one all emails have
 * (newsletter/email.mjs). What somebody wrote is repeated in one of them only: the notice to the
 * owner.
 */
import { letter } from '../newsletter/email.mjs';

/** @typedef {import('./core.mjs').Settings} Settings */

/** @param {{ link: string, off: string }} input @param {Settings} settings */
export const approvedEmail = ({ link, off }, settings) =>
  letter(
    {
      kind: 'comment',
      subject: 'Thank you for your comment',
      opening: `I read what you wrote on ${settings.siteName}, and everybody can see it now.`,
      button: { text: 'Open the page', url: link },
      leave: off,
    },
    settings,
  );

/** @param {{ link: string, off: string }} input @param {Settings} settings */
export const replyEmail = ({ link, off }, settings) =>
  letter(
    {
      kind: 'comment',
      subject: 'Somebody replied to your comment',
      opening: `There is a reply to what you wrote on ${settings.siteName}.`,
      button: { text: 'Read the reply', url: link },
      leave: off,
    },
    settings,
  );

/** Repeats nothing that was typed: see contact() in core.mjs. @param {Settings} settings */
export const receiptEmail = (settings) =>
  letter(
    {
      kind: 'contact',
      subject: 'Your message arrived',
      opening: `Thank you for writing to me through ${settings.siteName}. I read every message myself.`,
    },
    settings,
  );

/** @type {Record<string, [subject: string, line: string]>} */
const NOTICES = {
  comment: ['A new comment is waiting', 'Nobody sees it until you approve it.'],
  guestbook: ['Somebody signed the guestbook', 'Nobody sees it until you approve it.'],
  feedback: ['New feedback', 'Somebody sent feedback.'],
  suggestion: ['A new suggestion', 'Somebody has a suggestion.'],
  contact: ['A new message', 'Reply to this email to answer it.'],
};

/**
 * To the owner. A contact message comes along whole, so that a reply is one press; everything
 * else stays in one place, where it can be deleted.
 * @param {{ kind: string, page?: string, from?: { name: string, email: string, text: string } }} about
 * @param {Settings} settings
 */
export function noticeEmail({ kind, page, from }, settings) {
  const [subject, opening] = NOTICES[kind];
  return letter(
    {
      kind: 'owner',
      subject,
      opening,
      lines: [
        ...(page ? [`Page: ${page}`] : []),
        ...(from ? [`From: ${from.name}, ${from.email}`] : []),
      ],
      quote: from?.text,
      button: { text: 'Open the console', url: settings.consoleAddress },
    },
    settings,
  );
}
