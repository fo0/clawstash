import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { SearchStore } from '../search-store';
import { SnippetBuilder } from '../_fts-snippet';

/**
 * `SnippetBuilder` is a port of FTS5's `snippet()`, so SQLite itself is the
 * reference: every text and query here goes through both, and the strings must
 * be equal.
 */
const db = new Database(':memory:');
db.exec("CREATE VIRTUAL TABLE docs USING fts5(text, tokenize='porter unicode61')");
const store = new SearchStore(db, () => ({ stashes: [], total: 0 }));

const build = (text: string, query: string, size: number) =>
  new SnippetBuilder(store.buildFtsQuery(query), '<', '>').build(text, size);

/** What SQLite returns, or undefined when the text does not match the query. */
function reference(text: string, query: string, size: number): string | undefined {
  const match = store
    .buildFtsQuery(query)
    .map((phrase) => phrase.match)
    .join(' ');
  if (!match) return undefined;
  db.exec('DELETE FROM docs');
  db.prepare('INSERT INTO docs (text) VALUES (?)').run(text);
  return db
    .prepare(`SELECT snippet(docs, 0, '<', '>', '…', ${size}) FROM docs WHERE docs MATCH ?`)
    .pluck()
    .get(match) as string | undefined;
}

const filler = (count: number, word = 'filler') =>
  Array.from({ length: count }, (_, i) => `${word}${i}`).join(' ');

describe('SnippetBuilder', () => {
  it.each([
    ['a short text as a whole', '  (the rocket flew far).  ', 'rocket'],
    ['a prefix', 'python and pythonic code', 'pyth'],
    ['stemmed words', 'running policies made them happy, hopping runners', 'runs policy happy hop'],
    [
      'accents and case',
      'Übergröße mañana man\u0303ana NAÏVE ſtash',
      'ubergroße manana naive stash',
    ],
    ['a capital sharp s', 'DIE STRAẞE, die Straße und STRASSE', 'straße'],
    ['emoji', 'the 🤖 and 🚀 and ✅ 🧪generated', '🤖 🧪gen'],
    ['text without spaces', '日本語のテスト。日本語', '日本語'],
    ['a phrase', 'proxy for ai.example.com behind example.com', 'ai.example.com example'],
    ['overlapping phrases', 'a a a b a a b', 'a.a a.b a'],
    ['a match far from the start', `${filler(200)} needle ${filler(200)}`, 'needle'],
    ['a match near the end', `${filler(200)} needle ${filler(3)} !!`, 'needle'],
    ['the start of a sentence', `${filler(90)}. Then the needle ${filler(90)}`, 'needle'],
    ['a sentence after a colon', `${filler(90)}:\n\t so a needle ${filler(90)}`, 'needle'],
    [
      'the window with the most different words',
      `red red red ${filler(100)} red ${filler(9)} blue ${filler(100)} blue blue`,
      'red blue',
    ],
    [
      'a phrase longer than the window',
      `${filler(80)} ${filler(45, 'w')} end`,
      filler(45, 'w').replaceAll(' ', '.'),
    ],
    ['a text of several thousand words', `${filler(3000)} needle. ${filler(3000)}`, 'needle'],
  ])('matches SQLite for %s', (_case, text, query) => {
    for (const size of [32, 64]) {
      const expected = reference(text, query, size);
      expect(expected).toBeDefined();
      expect(build(text, query, size)).toBe(expected);
    }
  });

  it('matches SQLite for generated texts', () => {
    const words =
      'a ab abc run running policy policies docker docker-compose ai.example.com 2.11.9 straße man\u0303ana 🤖 🚀 ✅ ⚙️ 日本語 ΟΔΟΣ x_y 𝒳'.split(
        ' ',
      );
    const gaps = [' ', ' ', ' ', '\n', '. ', ': ', ', ', '.\n\n', '-', '**', ' — ', ''];
    let seed = 42;
    const pick = <T>(list: T[]): T => {
      seed = (seed * 1103515245 + 12345) % 0x80000000;
      return list[Math.floor((seed / 0x80000000) * list.length)];
    };
    let compared = 0;
    for (let round = 0; round < 400; round++) {
      const vocabulary = Array.from({ length: 5 }, () => pick(words));
      const text = Array.from({ length: 150 }, () => pick(vocabulary) + pick(gaps)).join('');
      const query = [pick(vocabulary), pick(vocabulary), pick(vocabulary).slice(0, 3)].join(' ');
      const expected = reference(text, query, 32);
      if (expected === undefined) continue;
      compared++;
      expect(build(text, query, 32), JSON.stringify({ query, text })).toBe(expected);
    }
    expect(compared).toBeGreaterThan(200);
  });

  it('returns undefined when nothing in the text matches', () => {
    expect(build('lorem ipsum', 'rocket', 32)).toBeUndefined();
    expect(build('', 'rocket', 32)).toBeUndefined();
  });

  it('still finds a word after thousands of different candidates', () => {
    const text = `${filler(8000, 'need')} needles ${filler(100)}`;
    expect(build(text, 'needle', 32)).toContain('<needles>');
  });

  it('finds a rare word after thousands of matches of a common one', () => {
    const text = `${'error in worker\n'.repeat(8000)}timeout`;
    expect(build(text, 'error timeout', 64)).toMatch(/<error> in worker\n<timeout>$/);
  });

  it('marks every word of the query, also those that extend each other', () => {
    const query = 'docker docker-compose docker-compose.yml dockerfile dockerhub';
    const text = 'docker or docker-compose, docker-compose.yml, dockerfile, dockerhub';
    expect(build(text, query, 32)).toBe(
      '<docker> or <docker-compose>, <docker-compose.yml>, <dockerfile>, <dockerhub>',
    );
  });

  it('compares words of any length', () => {
    const long = 'needle'.padEnd(200_000, 'x');
    expect(build(`some ${long} text`, 'needle', 32)).toBe(`some <${long}> text`);
  });

  it('limits the matches it considers per search, but keeps giving snippets', () => {
    const builder = new SnippetBuilder(store.buildFtsQuery('word rare'), '<', '>');
    const text = `${'word '.repeat(6000)}rare`;
    expect(builder.build(text, 32)).toContain('<rare>');
    for (let i = 0; i < 40; i++) builder.build(text, 32);
    expect(builder.build(text, 32)).toBe(`${Array<string>(32).fill('<word>').join(' ')}…`);
  });
});
