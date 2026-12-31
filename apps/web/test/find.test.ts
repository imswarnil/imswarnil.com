/** The search: what comes first, and what a small mistake still finds. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { close, type Entry, find } from '../src/scripts/find.ts';

const list: Entry[] = [
  { t: 'About', l: 'Who Swarnil is', u: '/about/', k: 'Page' },
  { t: 'Java from the first line', l: 'For people who never wrote code', u: '/j/', k: 'Course' },
  { t: 'Loops', l: 'Java from the first line', u: '/j/loops/', k: 'Lesson' },
  { t: 'Which city?', l: 'For a fresher', u: '/c/', k: 'Post', w: 'Bengaluru rent Pune' },
  { t: 'Café in Budapest', l: '', u: '/b/', k: 'Post' },
];
const found = (query: string) => find(list, query).map(({ u }) => u);

test('a title comes before a line, and a line before the text', () => {
  assert.deepEqual(found('java'), ['/j/', '/j/loops/']);
  assert.deepEqual(found('jav loo'), ['/j/loops/']);
  assert.deepEqual(found('rent'), ['/c/']);
});

test('every word has to be there, and nothing asked finds nothing', () => {
  assert.deepEqual(found('java pune'), []);
  assert.deepEqual(found('  '), []);
  assert.deepEqual(found('?!'), []);
});

test('accents do not matter, and neither does one wrong letter', () => {
  assert.deepEqual(found('cafe'), ['/b/']);
  assert.deepEqual(found('budpest'), ['/b/']);
  assert.deepEqual(found('bengalru'), ['/c/']);
  assert.equal(close('sql', 'sqll'), true);
  assert.equal(close('from', 'form'), true);
  assert.equal(close('java', 'jazz'), false);
});
