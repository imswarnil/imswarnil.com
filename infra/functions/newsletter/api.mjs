/**
 * The sign-up API's entry point: API Gateway's event in, core.mjs's answer out.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import { makeStart } from '../messages/start.mjs';
import { log, makeStore, setting } from './aws.mjs';
import { errorName, handle, PAGES } from './core.mjs';

/** @type {import('./core.mjs').Deps | undefined} */
let deps;
const ready = () =>
  (deps ??= {
    store: makeStore(new DynamoDBClient({}), setting('TABLE_NAME')),
    journeys: makeStart(new SQSClient({}), SendMessageCommand, setting('JOURNEY_QUEUE_URL')),
    settings: {
      authorName: setting('AUTHOR_NAME'),
      siteName: setting('SITE_NAME'),
      contactAddress: setting('CONTACT_ADDRESS'),
      siteAddress: setting('SITE_ADDRESS'),
      loginAddress: setting('LOGIN_ADDRESS'),
      welcomeCapPerDay: Number(setting('WELCOME_CAP_PER_DAY')),
      pushCapPerDay: Number(setting('PUSH_CAP_PER_DAY')),
      pushEnabled: process.env.PUSH_ENABLED === 'true',
    },
    now: () => new Date(),
    log,
  });

/**
 * The parts of API Gateway's event (payload format 2.0) that are used.
 * @typedef {object} ApiEvent
 * @property {string} rawPath
 * @property {string} [rawQueryString]
 * @property {Record<string, string | undefined>} [headers]
 * @property {string} [body]
 * @property {boolean} [isBase64Encoded]
 * @property {{ http: { method: string } }} requestContext
 */

/** @param {ApiEvent} event @returns {import('./core.mjs').Request} */
export const toRequest = (event) => ({
  method: event.requestContext.http.method,
  path: event.rawPath,
  query: new URLSearchParams(event.rawQueryString ?? ''),
  headers: event.headers ?? {},
  body: event.isBase64Encoded
    ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
    : (event.body ?? ''),
});

/** @param {ApiEvent} event */
export async function handler(event) {
  try {
    const { status, headers, body } = await handle(toRequest(event), ready());
    return { statusCode: status, headers, body };
  } catch (error) {
    log('failed', { error: errorName(error) });
    return {
      statusCode: 303,
      headers: { location: PAGES.problem, 'cache-control': 'no-store' },
      body: '',
    };
  }
}
