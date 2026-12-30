import assert from 'node:assert/strict';
import { test } from 'node:test';
import { move, readCsv, readMembers } from '../../scripts/import-ghost-members.mjs';
import { subscriberId } from '../functions/newsletter/core.mjs';

const HEAD =
  'id,email,name,note,subscribed_to_emails,complimentary_plan,stripe_customer_id,created_at,deleted_at,labels,tiers';
const line = (
  email: string,
  subscribed = 'true',
  created = '2026-01-02T03:04:05.000Z',
  deleted = '',
) => `1,${email},"A, ""B""","two\r\nlines",${subscribed},,,${created},${deleted},,`;
const FILE = [
  HEAD,
  line('Ana@Example.com'),
  line('ana@example.com'),
  line('ben@example.com'),
  line('no@example.com', 'false'),
  line('gone@example.com', 'true', undefined, '2026-02-02T00:00:00.000Z'),
  line('nonsense'),
  line('cy@example.com', 'true', 'x'),
  'short,row',
  '',
].join('\r\n');
const NOW = new Date('2026-12-30T12:00:00Z');
const tables = { people: 'p', messages: 'm' };

/** Stands in for both tables. */
function table(people: string[] = [], notes: Record<string, string> = {}) {
  const written: any[] = [];
  const names: string[] = [];
  const client = {
    async send(command: any): Promise<any> {
      const name = command.constructor.name;
      names.push(name);
      const { input } = command;
      if (name === 'GetItemCommand')
        return people.some((one) => input.Key.pk.S === `sub#${subscriberId(one)}`)
          ? { Item: {} }
          : {};
      if (name === 'QueryCommand') {
        const pk = input.ExpressionAttributeValues[':pk'].S;
        const one = Object.keys(notes).find((email) => pk === `PERSON#${subscriberId(email)}`);
        return { Items: one ? [{ sk: { S: notes[one] } }] : [] };
      }
      written.push(input.TransactItems);
      return {};
    },
  };
  return { client, written, names };
}

test('the file: quotes, commas and new lines in a field, and only who is subscribed', () => {
  assert.deepEqual(readCsv('\uFEFFa,"b ""c"",\nd",\r\n1,,3'), [
    ['a', 'b "c",\nd', ''],
    ['1', '', '3'],
  ]);
  const { people, counts } = readMembers(FILE);
  assert.deepEqual(
    people.map(({ email, createdAt }) => [email, createdAt]),
    [
      ['Ana@example.com', '2026-01-02T03:04:05.000Z'],
      ['ben@example.com', '2026-01-02T03:04:05.000Z'],
    ],
  );
  assert.deepEqual(counts, { inTheFile: 8, notSubscribed: 2, notWhole: 3, twice: 1 });
  assert.throws(() => readMembers('email,name\na@b.co,A'));
});

test('without --write nothing is written', async () => {
  const t = table();
  const { people } = readMembers(FILE);
  const counts = await move(people, { client: t.client, tables, write: false, now: NOW });
  assert.deepEqual(counts, { alreadyThere: 0, stopped: 0, left: 0, toMove: 2, moved: 0 });
  assert.ok(!t.names.includes('TransactWriteItemsCommand'));
});

test('one person is one write, with the day they joined, and it holds only if they are new', async () => {
  const t = table();
  const [ana] = readMembers(FILE).people;
  await move([ana], { client: t.client, tables, write: true, now: NOW });
  const [[person, note, stopped]] = t.written;
  assert.equal(person.Put.TableName, 'p');
  assert.equal(person.Put.Item.pk.S, `sub#${ana.id}`);
  assert.equal(person.Put.Item.createdAt.S, '2026-01-02T03:04:05.000Z');
  assert.match(person.Put.Item.token.S, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(note.Put.Item.sk.S, 'MOVED');
  assert.ok(!JSON.stringify(note).includes('@'));
  assert.equal(stopped.ConditionCheck.Key.sk.S, 'STOPPED');
  for (const { ConditionExpression } of [person.Put, note.Put, stopped.ConditionCheck])
    assert.equal(ConditionExpression, 'attribute_not_exists(pk)');
});

test('who is there, who bounced and who left are not added', async () => {
  const { people } = readMembers(FILE);
  for (const [t, reason] of [
    [table(['ana@example.com', 'ben@example.com']), 'alreadyThere'],
    [table([], { 'ana@example.com': 'STOPPED', 'ben@example.com': 'STOPPED' }), 'stopped'],
    [table([], { 'ana@example.com': 'JOURNEY#welcome', 'ben@example.com': 'MOVED' }), 'left'],
  ] as const) {
    const counts = await move(people, { client: t.client, tables, write: true, now: NOW });
    assert.equal(counts[reason], 2);
    assert.equal(counts.moved, 0);
    assert.equal(t.written.length, 0);
  }
});
