/**
 * What became of an email: SES tells EventBridge, and EventBridge starts this function. It writes
 * the result next to the message, and after a lasting bounce or a spam report it marks the person,
 * so that nothing more goes out to them.
 *
 * The mark is PERSON#{id} / STOPPED in the messages table, where {id} is the hash the newsletter
 * uses. So this function needs no right on the list of people, and the mark stays when they leave.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { log, setting } from '../newsletter/aws.mjs';
import { cleanAddress, errorName, subscriberId } from '../newsletter/core.mjs';
import { makeEventStore } from './aws.mjs';

/** @typedef {'delivered' | 'bounced' | 'spam' | 'rejected'} Outcome */

/** @type {Record<string, Outcome>} */
const OUTCOMES = {
  'Email Delivered': 'delivered',
  'Email Bounced': 'bounced',
  'Email Complaint Received': 'spam',
  'Email Rejected': 'rejected',
};

/** "A. Person <a@b.co>" or "a@b.co". @param {unknown} raw */
function personIn(raw) {
  if (typeof raw !== 'string') return null;
  const address = cleanAddress(/<([^<>]+)>\s*$/.exec(raw)?.[1] ?? raw);
  return address ? subscriberId(address) : null;
}

/**
 * @param {any} event  https://docs.aws.amazon.com/ses/latest/dg/monitoring-eventbridge.html
 * @param {{ store: ReturnType<typeof makeEventStore>, now: () => Date, log: (event: string, fields?: Record<string, unknown>) => void }} deps
 */
export async function record(event, deps) {
  const outcome = OUTCOMES[event?.['detail-type']];
  const detail = event?.detail;
  if (!outcome || !detail?.mail) return;
  const at = deps.now().toISOString();

  // Lasting: the address does not exist. Anything else may be a full mailbox or a holiday note.
  const lasting = outcome === 'bounced' && detail.bounce?.bounceType === 'Permanent';
  // Some mail services also report "this is not spam".
  const spam = outcome === 'spam' && detail.complaint?.complaintFeedbackType !== 'not-spam';
  if (lasting || spam) {
    for (const raw of detail.mail.destination ?? []) {
      const person = personIn(raw);
      if (person) await deps.store.stop(person, outcome, at);
    }
    deps.log('person_stopped', { why: outcome });
  }

  // Mail from other parts of the site comes without the tag, and only the mark above concerns it.
  const id = detail.mail.tags?.msg?.[0];
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return;
  await deps.store.outcome(id, outcome, at, String(detail.bounce?.bounceType ?? ''));
  deps.log('mail_outcome', { outcome });
}

/** @type {Parameters<typeof record>[1] | undefined} */
let deps;

/** @param {unknown} event */
export async function handler(event) {
  try {
    deps ??= {
      store: makeEventStore(new DynamoDBClient({}), setting('MESSAGES_TABLE')),
      now: () => new Date(),
      log,
    };
    await record(event, deps);
  } catch (error) {
    // Lambda writes the text of an error to the log, and that text can hold an address.
    log('event_failed', { error: errorName(error) });
    // eslint-disable-next-line preserve-caught-error -- a cause would be logged with its text
    throw new Error('The event was not recorded.');
  }
}
