/**
 * The private worker's entry point: one job from the queue in, core.mjs does it. Nothing on the
 * internet can reach it.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { CreateScheduleCommand, SchedulerClient } from '@aws-sdk/client-scheduler';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';
import { SSMClient } from '@aws-sdk/client-ssm';
import { setTimeout as wait } from 'node:timers/promises';
import { log, setting } from '../newsletter/aws.mjs';
import { errorName } from '../newsletter/core.mjs';
import { makeMail, makeQueue, makeStore, makeTimers, readOrMakeKey } from './aws.mjs';
import { work } from './core.mjs';
import { makeBlog } from './ghost.mjs';
import { makeYoutube } from './youtube.mjs';

/** @returns {import('./core.mjs').Deps['notify']} */
function makeNotify() {
  const name = process.env.PUSH_FUNCTION;
  if (!name) return null;
  const client = new LambdaClient({});
  return async (message) => {
    await client.send(
      new InvokeCommand({
        FunctionName: name,
        InvocationType: 'Event',
        Payload: Buffer.from(JSON.stringify(message)),
      }),
    );
  };
}

/** @type {import('./core.mjs').Deps | undefined} */
let deps;
const ready = async () =>
  (deps ??= {
    store: makeStore(new DynamoDBClient({}), {
      messages: setting('MESSAGES_TABLE'),
      people: setting('PEOPLE_TABLE'),
    }),
    enqueue: makeQueue(new SQSClient({}), SendMessageBatchCommand, setting('QUEUE_URL')),
    setTimer: makeTimers(new SchedulerClient({}), CreateScheduleCommand, {
      group: setting('TIMER_GROUP'),
      roleArn: setting('TIMER_ROLE_ARN'),
      queueArn: setting('QUEUE_ARN'),
    }),
    // One try: the SDK's own second try after a broken connection could send an email twice.
    sendMail: makeMail(new SESv2Client({ maxAttempts: 1 }), {
      from: setting('MAIL_FROM'),
      replyTo: setting('CONTACT_ADDRESS'),
      configurationSet: setting('CONFIGURATION_SET'),
    }),
    notify: makeNotify(),
    youtube: makeYoutube(fetch),
    blog: { address: setting('BLOG_ADDRESS'), ...makeBlog(fetch, setting('BLOG_ADDRESS')) },
    key: await readOrMakeKey(new SSMClient({}), setting('KEY_PARAMETER')),
    site: {
      authorName: setting('AUTHOR_NAME'),
      siteName: setting('SITE_NAME'),
      contactAddress: setting('CONTACT_ADDRESS'),
      siteAddress: setting('SITE_ADDRESS'),
    },
    workers: Number(setting('WORKERS')),
    now: () => new Date(),
    wait: async (ms) => void (await wait(ms)),
    log,
  });

/** @param {{ Records: { body: string }[] }} event  one record: the queue gives them one by one */
export async function handler(event) {
  try {
    for (const { body } of event.Records) await work(JSON.parse(body), await ready());
  } catch (error) {
    // Lambda writes the text of an error to the log, and that text can hold an address.
    log('job_failed', { error: errorName(error) });
    // eslint-disable-next-line preserve-caught-error -- a cause would be logged with its text
    throw new Error('The job goes back to the queue.');
  }
}
