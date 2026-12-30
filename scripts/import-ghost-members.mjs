/**
 * Moves the people who get Ghost's newsletter into the site's own list, from the file Ghost makes
 * (Members, the gear, Export all members). One time, by hand:
 *
 *   node scripts/import-ghost-members.mjs members.csv                      reads the file, asks AWS nothing
 *   node scripts/import-ghost-members.mjs members.csv --stage prod --profile imswarnil
 *                                                                          compares it with the list, writes nothing
 *   node scripts/import-ghost-members.mjs members.csv --stage prod --profile imswarnil --write
 *
 * It says how many, never who. Only somebody Ghost has as subscribed is moved, with the day they
 * joined there. Nobody is emailed and no welcome journey starts: that takes a job in the queue, and
 * this puts none there.
 *
 * Left out for good:
 *   - who is on the list already
 *   - who bounced or complained: PERSON#{id} / STOPPED in the messages table
 *   - who was on the list and left. Leaving deletes the address and keeps no note of it, but the
 *     messages table still knows that key: from a journey (400 days), or from this script, which
 *     writes PERSON#{id} / MOVED beside everybody it moves. Somebody who joined by the form while
 *     the welcome emails were off or over their daily cap, and then left, left no trace at all
 */
import {
  DynamoDBClient,
  GetItemCommand,
  QueryCommand,
  TransactWriteItemsCommand,
} from '@aws-sdk/client-dynamodb';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { cleanAddress, newToken, subscriberId } from '../infra/functions/newsletter/core.mjs';

const REGION = 'ap-southeast-2';
const TABLES = {
  staging: { people: 'newsletter-staging', messages: 'imswarnil-messages-staging' },
  prod: { people: 'newsletter', messages: 'imswarnil-messages' },
};
const KEEP_DAYS = 400;

/** The rows of a CSV file. A field in quotes can hold commas, quotes and new lines. @param {string} text */
export function readCsv(text) {
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  for (const [, quoted, plain = '', end] of text
    .replace(/^\uFEFF/, '')
    .matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    row.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    if (end === ',') continue;
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  }
  return rows;
}

/**
 * Who in the file may be moved, and how many may not and why.
 * @param {string} csv
 */
export function readMembers(csv) {
  const [head = [], ...rows] = readCsv(csv);
  const at = (/** @type {string} */ name) => head.indexOf(name);
  const [email, subscribed, created] = ['email', 'subscribed_to_emails', 'created_at'].map(at);
  if (email < 0 || subscribed < 0 || created < 0)
    throw new Error('This is not an export of members from Ghost: a column is missing.');
  const deleted = at('deleted_at');
  const counts = { inTheFile: rows.length, notSubscribed: 0, notWhole: 0, twice: 0 };
  /** @type {Map<string, { id: string, email: string, createdAt: string }>} */
  const people = new Map();
  for (const row of rows) {
    if (row.length !== head.length) {
      counts.notWhole += 1;
      continue;
    }
    if (row[subscribed].trim().toLowerCase() !== 'true' || (deleted >= 0 && row[deleted] !== '')) {
      counts.notSubscribed += 1;
      continue;
    }
    const address = cleanAddress(row[email]);
    const joined = Date.parse(row[created]);
    if (!address || Number.isNaN(joined)) counts.notWhole += 1;
    else if (people.has(subscriberId(address))) counts.twice += 1;
    else {
      const id = subscriberId(address);
      people.set(id, { id, email: address, createdAt: new Date(joined).toISOString() });
    }
  }
  return { people: [...people.values()], counts };
}

/**
 * @param {ReturnType<typeof readMembers>['people']} people
 * @param {{ client: { send: (command: any) => Promise<any> }, tables: { people: string, messages: string }, write: boolean, now: Date }} deps
 */
export async function move(people, { client, tables, write, now }) {
  const counts = { alreadyThere: 0, stopped: 0, left: 0, toMove: 0, moved: 0 };
  for (const { id, email, createdAt } of people) {
    const listed = await client.send(
      new GetItemCommand({
        TableName: tables.people,
        Key: { pk: { S: `sub#${id}` } },
        ProjectionExpression: 'pk',
        ConsistentRead: true,
      }),
    );
    if (listed.Item) {
      counts.alreadyThere += 1;
      continue;
    }
    const known = await client.send(
      new QueryCommand({
        TableName: tables.messages,
        KeyConditionExpression: 'pk = :pk',
        ProjectionExpression: 'sk',
        ExpressionAttributeValues: { ':pk': { S: `PERSON#${id}` } },
        ConsistentRead: true,
      }),
    );
    /** @type {{ sk?: { S?: string } }[]} */
    const notes = known.Items ?? [];
    if (notes.length > 0) {
      counts[notes.some(({ sk }) => sk?.S === 'STOPPED') ? 'stopped' : 'left'] += 1;
      continue;
    }
    counts.toMove += 1;
    if (!write) continue;
    const at = now.toISOString();
    const isNew = 'attribute_not_exists(pk)';
    // All or nothing. Somebody who joins in this very second makes it stop, and it can run again.
    await client.send(
      new TransactWriteItemsCommand({
        TransactItems: [
          {
            Put: {
              TableName: tables.people,
              Item: {
                pk: { S: `sub#${id}` },
                email: { S: email },
                token: { S: newToken() },
                createdAt: { S: createdAt },
                from: { S: 'ghost' },
                movedAt: { S: at },
              },
              ConditionExpression: isNew,
            },
          },
          {
            Put: {
              TableName: tables.messages,
              Item: {
                pk: { S: `PERSON#${id}` },
                sk: { S: 'MOVED' },
                at: { S: at },
                from: { S: 'ghost' },
                expiresAt: { N: String(Math.floor(now.getTime() / 1000) + KEEP_DAYS * 86_400) },
              },
              ConditionExpression: isNew,
            },
          },
          {
            ConditionCheck: {
              TableName: tables.messages,
              Key: { pk: { S: `PERSON#${id}` }, sk: { S: 'STOPPED' } },
              ConditionExpression: isNew,
            },
          },
        ],
      }),
    );
    counts.moved += 1;
  }
  return counts;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      stage: { type: 'string' },
      profile: { type: 'string' },
      write: { type: 'boolean', default: false },
    },
  });
  const { stage, profile, write } = values;
  if (positionals.length !== 1) throw new Error('Name the file, and only that.');
  const { people, counts } = readMembers(readFileSync(positionals[0], 'utf8'));
  console.log('In the file:', { ...counts, subscribed: people.length });
  if (!profile && !stage && !write) return console.log('Nothing was asked of AWS or written.');
  if (!profile || (stage !== 'staging' && stage !== 'prod'))
    throw new Error('Name --stage (staging or prod) and --profile.');

  // Stops here unless the profile is signed in to this project.
  execFileSync(fileURLToPath(new URL('./assert-account.sh', import.meta.url)), [profile], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const client = new DynamoDBClient({ region: REGION, profile });
  const result = await move(people, { client, tables: TABLES[stage], write, now: new Date() });
  console.log(`In ${stage}:`, result);
  if (!write) console.log('Nothing was written. Add --write to do it.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main().catch((error) => {
    // The kind of a service's error only: its text can hold an address.
    const ours = error instanceof Error && error.name === 'Error' && !('$metadata' in error);
    console.error(`import: ${ours ? error.message : (error?.name ?? 'Error')}. Safe to run again.`);
    process.exitCode = 1;
  });
