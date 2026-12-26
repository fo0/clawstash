import { readdirSync, readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { startOfStem, stemOf } from '../stem';

/** What SQLite itself makes of each word; undefined where it sees several. */
function stemsOfSqlite(words: readonly string[]): (string | undefined)[] {
  const db = new Database(':memory:');
  db.exec(`
    CREATE VIRTUAL TABLE t USING fts5(text, tokenize='porter unicode61');
    CREATE VIRTUAL TABLE terms USING fts5vocab(t, instance);
  `);
  const insert = db.prepare('INSERT INTO t (rowid, text) VALUES (?, ?)');
  db.transaction(() => words.forEach((word, i) => insert.run(i + 1, word)))();
  const out: string[][] = words.map(() => []);
  const rows = db.prepare('SELECT doc, term FROM terms').all() as { doc: number; term: string }[];
  for (const { doc, term } of rows) out[doc - 1]!.push(term);
  db.close();
  return out.map((terms) => (terms.length === 1 ? terms[0] : undefined));
}

/** Every word of the documents of this repo. */
function wordsOfDocs(): string[] {
  const files = ['docs', 'agent_docs'].flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.md'))
      .map((name) => `${folder}/${name}`),
  );
  const text = files.map((file) => readFileSync(file, 'utf8')).join('\n');
  return text.toLowerCase().match(/[a-z\d]+/g) ?? [];
}

/** Every ending the algorithm knows, alone and in pairs, behind stems of every shape. */
function madeUp(): string[] {
  const stems = 'a b by cr hop hopp sky tr troubl fil fill sens rel oper hyster gyr yell müll wör x'
    .split(' ')
    .concat('controll', 'electr', 'form', 'adopt', 'bow', 'fly', 'say', 'conflat', 'siz');
  const ends =
    's es ies sses ss ed eed ing at bl iz y ational tional enci anci izer logi bli alli entli eli ousli ization ation ator alism iveness fulness ousness aliti iviti biliti icate ative alize iciti ical ful ness al ance ence er ic able ible ant ement ment ent ion sion tion ou ism ate iti ous ive ize e l ll le ity ally ably'.split(
      ' ',
    );
  const once = stems.flatMap((stem) => [stem, ...ends.map((end) => stem + end)]);
  return [...once, ...stems.flatMap((stem) => ends.flatMap((a) => ends.map((b) => stem + a + b)))];
}

describe('the stem of a word', () => {
  const words = [
    ...new Set([...madeUp(), ...wordsOfDocs(), 'a'.repeat(62) + 'ing', 'ä'.repeat(33)]),
  ];
  const theirs = stemsOfSqlite(words);
  const known = words.flatMap((word, i) => (theirs[i] === undefined ? [] : [[word, theirs[i]!]]));
  // It takes the accents off first, and so does the caller of `stemOf`.
  const bare = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '');

  it('is the one of SQLite', () => {
    expect(known.length).toBeGreaterThan(20_000);
    const other = known.filter(([word, stem]) => stemOf(bare(word!)) !== stem);
    expect(other.slice(0, 20).map(([word, stem]) => [word, stem, stemOf(bare(word!))])).toEqual([]);
  });

  it('is looked for by letters the word itself begins with', () => {
    const missed = known.filter(([word, stem]) => {
      const starts = Array.from({ length: stem!.length }, (_, i) => stem!.slice(0, i + 1));
      return !starts.every((start) => bare(word!).startsWith(startOfStem(start)));
    });
    expect(missed.slice(0, 20)).toEqual([]);
  });

  it('keeps a word whose letters are not Latin', () => {
    const others = ['документами', '漢字', 'ελληνικη', 'мир'];
    expect(others.map((word) => stemOf(bare(word)))).toEqual(stemsOfSqlite(others));
  });
});
