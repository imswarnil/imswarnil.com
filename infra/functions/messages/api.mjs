/**
 * The public function's entry point: API Gateway's event in, public.mjs's answer out.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';
import { SSMClient } from '@aws-sdk/client-ssm';
import { log, setting } from '../newsletter/aws.mjs';
import { errorName } from '../newsletter/core.mjs';
import { makePublicStore, makeQueue, makeSecret, readKey } from './aws.mjs';
import { GO } from './links.mjs';
import { answer, sendOn } from './public.mjs';

/** @type {import('./public.mjs').Deps | undefined} */
let deps;
const ready = async () => {
  if (deps) return deps;
  const ssm = new SSMClient({});
  const now = () => new Date();
  return (deps = {
    store: makePublicStore(new DynamoDBClient({}), setting('MESSAGES_TABLE')),
    enqueue: makeQueue(new SQSClient({}), SendMessageBatchCommand, setting('QUEUE_URL')),
    key: await readKey(ssm, setting('KEY_PARAMETER')),
    blog: {
      address: setting('BLOG_ADDRESS'),
      secret: makeSecret(ssm, setting('BLOG_SECRET_PARAMETER'), now),
    },
    now,
    log,
  });
};

/** @param {import('../newsletter/api.mjs').ApiEvent} event */
export async function handler(event) {
  try {
    const { status, headers, body } = await answer(
      {
        method: event.requestContext.http.method,
        path: event.rawPath,
        query: new URLSearchParams(event.rawQueryString ?? ''),
        headers: event.headers ?? {},
        body: Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8'),
      },
      await ready(),
    );
    return { statusCode: status, headers, body };
  } catch (error) {
    log('failed', { error: errorName(error) });
    // Somebody pressed a link: the first page is better than an error.
    if (event.rawPath.startsWith(`${GO}/`)) {
      const { status, headers, body } = sendOn('/');
      return { statusCode: status, headers, body };
    }
    // The hub tries again after this.
    return { statusCode: 500, headers: { 'cache-control': 'no-store' }, body: '' };
  }
}
