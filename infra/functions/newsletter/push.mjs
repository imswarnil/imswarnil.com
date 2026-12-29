/**
 * Sends one notification to every browser that said yes. The owner runs it by hand; nothing on
 * the internet can reach it, and it is the only function that may read the signing key.
 *
 *   { "title": "A new video is out", "body": "What it is about", "path": "/" }
 *
 * "dryRun": true counts the browsers and sends nothing.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { log, makeStore, setting } from './aws.mjs';
import { errorName, isPushEndpoint } from './core.mjs';
import { pushRequest } from './webpush.mjs';

const AT_ONCE = 20;

/**
 * @param {Record<string, unknown>} event
 * @returns {{ title: string, body: string, path: string }}
 */
export function checkMessage(event) {
  const { title, body = '', path = '/' } = event;
  if (typeof title !== 'string' || title.trim() === '' || title.length > 80)
    throw new Error('"title" must be 1 to 80 characters.');
  if (typeof body !== 'string' || body.length > 200)
    throw new Error('"body" must be at most 200 characters.');
  if (typeof path !== 'string' || !/^\/(?!\/)[A-Za-z0-9/_-]*$/.test(path))
    throw new Error('"path" must be a page on the site, like /videos/.');
  return { title: title.trim(), body: body.trim(), path };
}

/**
 * @param {{ title: string, body: string, path: string }} message
 * @param {{
 *   store: Pick<ReturnType<typeof makeStore>, 'pushSubscriptions' | 'removePush'>,
 *   vapid: { subject: string, publicKey: string, privateKey: string },
 *   fetch: (url: string, init: RequestInit) => Promise<{ status: number }>,
 *   dryRun?: boolean,
 * }} deps
 */
export async function sendToAll(message, { store, vapid, fetch, dryRun = false }) {
  const result = { browsers: 0, sent: 0, gone: 0, failed: 0 };
  const payload = JSON.stringify(message);

  /** @param {{ id: string, endpoint: string, p256dh: string, auth: string }} subscription */
  const sendOne = async (subscription) => {
    try {
      if (!isPushEndpoint(subscription.endpoint)) throw new Error('not a push service');
      const { url, ...init } = pushRequest(subscription, payload, vapid, { urgency: 'normal' });
      const { status } = await fetch(url, {
        method: init.method,
        headers: init.headers,
        body: new Uint8Array(init.body),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (status === 404 || status === 410) {
        // The browser took its yes back, or is gone.
        await store.removePush(subscription.id);
        result.gone += 1;
      } else if (status >= 200 && status < 300) result.sent += 1;
      else {
        result.failed += 1;
        log('push_refused', { status });
      }
    } catch (error) {
      result.failed += 1;
      log('push_failed', { error: errorName(error) });
    }
  };

  /** @type {Promise<void>[]} */
  let batch = [];
  for await (const subscription of store.pushSubscriptions()) {
    result.browsers += 1;
    if (dryRun) continue;
    batch.push(sendOne(subscription));
    if (batch.length === AT_ONCE) {
      await Promise.all(batch);
      batch = [];
    }
  }
  await Promise.all(batch);
  return result;
}

/** @param {Record<string, unknown>} event */
export async function handler(event) {
  const message = checkMessage(event);
  const key = await new SSMClient({}).send(
    new GetParameterCommand({ Name: setting('PUSH_KEY_PARAMETER'), WithDecryption: true }),
  );
  const result = await sendToAll(message, {
    store: makeStore(new DynamoDBClient({}), setting('TABLE_NAME')),
    vapid: {
      subject: `mailto:${setting('CONTACT_ADDRESS')}`,
      publicKey: setting('PUSH_PUBLIC_KEY'),
      privateKey: key.Parameter?.Value ?? '',
    },
    fetch,
    dryRun: event.dryRun === true,
  });
  log('push_done', result);
  return result;
}
