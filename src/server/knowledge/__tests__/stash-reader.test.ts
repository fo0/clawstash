import { afterEach, beforeEach, expect, it } from 'vitest';
import { ClawStashDB } from '../../db';
import { CAPS } from '../rules/caps';
import { firstSentence } from '../rules/sentence';
import { digest } from '../rules/text';
import { readForRules } from '../stash-reader';

let db: ClawStashDB;
beforeEach(() => {
  db = new ClawStashDB(':memory:');
});
afterEach(() => db.close());

const read = (id: string) => readForRules(db.knowledge.db, id)!;

it('reads a stash as it is stored', () => {
  const { id } = db.createStash({
    name: 'Harbour',
    description: 'Tides',
    tags: ['sea'],
    metadata: { a: 1 },
    files: [
      { filename: 'b.md', content: 'One\0two' },
      { filename: 'a.md', content: 'Three' },
    ],
  });
  expect(read(id)).toMatchObject(db.getStash(id)!);
  expect(readForRules(db.knowledge.db, 'gone')).toBeNull();
});

it('leaves out what no rule reads, without a change to what they say', () => {
  const big = `# Tides\n\nHigh at noon. ${'Über das Meer. '.repeat(400_000)}`;
  const { id } = db.createStash({
    name: 'Harbour',
    files: [
      { filename: 'photo.png', content: 'iVBORw0KGgo=', encoding: 'base64' },
      { filename: 'big.md', content: big },
    ],
  });
  const stash = read(id);
  const whole = db.getStash(id)!;
  expect(stash.files.map((file) => file.content.length)).toEqual([0, CAPS.tableText + 1]);
  expect(digest(stash)).toEqual(digest(whole));
  expect(firstSentence(stash.files, '')).toBe(firstSentence(whole.files, ''));
});
