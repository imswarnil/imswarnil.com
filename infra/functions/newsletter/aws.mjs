/**
 * The table and the mail service, behind the small interfaces core.mjs asks for.
 * The AWS SDK is the one that comes with the Lambda runtime: nothing is bundled.
 *
 * One table, one key. What the key starts with says what an item is:
 *   sub#<hash of the address>             somebody on the newsletter: email, token, dates
 *   push#<hash of the endpoint>           a browser that said yes to notifications
 *   count#<what>#<day>                    the day's count, removed by the table two days later
 */
import {
  DeleteItemCommand,
  PutItemCommand,
  ScanCommand,
  UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { SendEmailCommand } from '@aws-sdk/client-sesv2';

/** @param {unknown} error */
const conditionFailed = (error) =>
  error instanceof Error && error.name === 'ConditionalCheckFailedException';

/**
 * Run a write that carries a condition: true when it held, false when it did not.
 * @param {Promise<unknown>} write
 */
async function held(write) {
  try {
    await write;
    return true;
  } catch (error) {
    if (conditionFailed(error)) return false;
    throw error;
  }
}

/**
 * @param {Pick<import('@aws-sdk/client-dynamodb').DynamoDBClient, 'send'>} client
 * @param {string} table
 */
export function makeStore(client, table) {
  return {
    /** @type {import('./core.mjs').Store['addSubscriber']} */
    addSubscriber: ({ id, email, token, createdAt }) =>
      held(
        client.send(
          new PutItemCommand({
            TableName: table,
            Item: {
              pk: { S: `sub#${id}` },
              email: { S: email },
              token: { S: token },
              createdAt: { S: createdAt },
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          }),
        ),
      ),

    /** @type {import('./core.mjs').Store['markWelcomed']} */
    async markWelcomed(id, at) {
      // Only if still there: an update would otherwise bring back somebody who just left.
      await held(
        client.send(
          new UpdateItemCommand({
            TableName: table,
            Key: { pk: { S: `sub#${id}` } },
            UpdateExpression: 'SET welcomedAt = :at',
            ConditionExpression: 'attribute_exists(pk)',
            ExpressionAttributeValues: { ':at': { S: at } },
          }),
        ),
      );
    },

    /** @type {import('./core.mjs').Store['removeSubscriber']} */
    removeSubscriber: (id, token) =>
      held(
        client.send(
          new DeleteItemCommand({
            TableName: table,
            Key: { pk: { S: `sub#${id}` } },
            ConditionExpression: '#token = :token',
            ExpressionAttributeNames: { '#token': 'token' },
            ExpressionAttributeValues: { ':token': { S: token } },
          }),
        ),
      ),

    /** @type {import('./core.mjs').Store['count']} */
    count: (kind, day, cap) =>
      held(
        client.send(
          new UpdateItemCommand({
            TableName: table,
            Key: { pk: { S: `count#${kind}#${day}` } },
            UpdateExpression: 'SET expiresAt = :gone ADD #n :one',
            ConditionExpression: 'attribute_not_exists(#n) OR #n < :cap',
            ExpressionAttributeNames: { '#n': 'n' },
            ExpressionAttributeValues: {
              ':one': { N: '1' },
              ':cap': { N: String(cap) },
              ':gone': { N: String(Date.parse(`${day}T00:00:00Z`) / 1000 + 3 * 86_400) },
            },
          }),
        ),
      ),

    /** @type {import('./core.mjs').Store['addPush']} */
    async addPush({ id, endpoint, p256dh, auth, createdAt }) {
      await client.send(
        new PutItemCommand({
          TableName: table,
          Item: {
            pk: { S: `push#${id}` },
            endpoint: { S: endpoint },
            p256dh: { S: p256dh },
            auth: { S: auth },
            createdAt: { S: createdAt },
          },
        }),
      );
    },

    /** @type {import('./core.mjs').Store['removePush']} */
    async removePush(id) {
      await client.send(
        new DeleteItemCommand({ TableName: table, Key: { pk: { S: `push#${id}` } } }),
      );
    },

    /** Every browser that said yes, a page of the table at a time. */
    async *pushSubscriptions() {
      /** @type {Record<string, import('@aws-sdk/client-dynamodb').AttributeValue> | undefined} */
      let from;
      do {
        /** @type {import('@aws-sdk/client-dynamodb').ScanCommandOutput} */
        const page = await client.send(
          new ScanCommand({
            TableName: table,
            FilterExpression: 'begins_with(pk, :push)',
            ProjectionExpression: 'pk, endpoint, p256dh, auth',
            ExpressionAttributeValues: { ':push': { S: 'push#' } },
            ExclusiveStartKey: from,
          }),
        );
        for (const item of page.Items ?? []) {
          yield {
            id: (item.pk?.S ?? '').slice('push#'.length),
            endpoint: item.endpoint?.S ?? '',
            p256dh: item.p256dh?.S ?? '',
            auth: item.auth?.S ?? '',
          };
        }
        from = page.LastEvaluatedKey;
      } while (from);
    },
  };
}

/**
 * @param {Pick<import('@aws-sdk/client-sesv2').SESv2Client, 'send'>} client
 * @param {{ from: string, replyTo: string }} sender
 * @returns {import('./core.mjs').Mail}
 */
export function makeMail(client, { from, replyTo }) {
  return {
    async send({ to, subject, text, html, headers }) {
      await client.send(
        new SendEmailCommand({
          FromEmailAddress: from,
          ReplyToAddresses: [replyTo],
          Destination: { ToAddresses: [to] },
          Content: {
            Simple: {
              Subject: { Data: subject, Charset: 'UTF-8' },
              Body: {
                Text: { Data: text, Charset: 'UTF-8' },
                Html: { Data: html, Charset: 'UTF-8' },
              },
              Headers: Object.entries(headers).map(([Name, Value]) => ({ Name, Value })),
            },
          },
        }),
      );
    },
  };
}

/**
 * One line of JSON per thing that happened. Callers never pass an address, a token or an endpoint.
 * @param {string} event
 * @param {Record<string, unknown>} [fields]
 */
export const log = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields }));

/** @param {string} name */
export function setting(name) {
  const value = process.env[name];
  if (!value) throw new Error(`The setting ${name} is missing.`);
  return value;
}
