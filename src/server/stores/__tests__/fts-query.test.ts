import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { SearchStore } from '../search-store';
import { limitOverlappingPhrases, type QueryPhrase } from '../_fts-query';

/** `docker*` is a prefix, `a` an exact term, `docker.comp*` a phrase of two terms. */
function phrase(text: string): QueryPhrase {
  const isPrefix = text.endsWith('*');
  const terms = (isPrefix ? text.slice(0, -1) : text).split('.');
  return { match: text, terms, isPrefix };
}

const limited = (...words: string[]) =>
  limitOverlappingPhrases(words.map(phrase)).map((p) => p.match);

describe('limitOverlappingPhrases', () => {
  it('returns an ordinary query unchanged, repeated words included', () => {
    const words = ['docker*', 'compose*', 'docker*', 'doc*', 'on*', 'a', 'web.01*'];
    expect(limited(...words)).toEqual(words);
  });

  it('keeps four copies of a repeated word and every other word, in order', () => {
    const words = [...Array<string>(30).fill('a'), 'docker*', ...Array<string>(10).fill('a')];
    expect(limited(...words)).toEqual(['a', 'a', 'a', 'a', 'docker*']);
  });

  it('keeps the longest of the words that extend each other', () => {
    const words = ['ab*', 'abc*', 'abcd*', 'abcde*', 'abcdef*', 'abcdefg*'];
    expect(limited(...words)).toEqual(['abcd*', 'abcde*', 'abcdef*', 'abcdefg*']);
  });

  it('recognizes a phrase that starts longer ones', () => {
    const phrases = ['a.b.c.d*', 'a.b.c*', 'a.b.cc*', 'a.bc*'];
    expect(limited(...phrases, 'a.b.c.d.e*', 'a.b*', 'a*')).toEqual([
      'a.b.c.d*',
      'a.b.c*',
      'a.b.cc*',
      'a.bc*',
      'a.b.c.d.e*',
      'a.b*',
    ]);
  });

  it('keeps a word whose extensions never match at the same place', () => {
    const words = ['q1*', ...Array.from({ length: 10 }, (_, i) => `q1${i}*`)];
    expect(limited(...words)).toEqual(words);
    const names = [
      'docker*',
      'docker.compose*',
      'docker.compose.yml*',
      'dockerfile*',
      'dockerhub*',
    ];
    expect(limited(...names)).toEqual(names);
  });

  it('does not take a prefix for the exact term it starts with', () => {
    // `a` must match the token "a", which `a*` or `ab*` do not guarantee.
    const words = ['a*', 'ab*', 'a*', 'ab*', 'a*', 'ab*'];
    expect(limited(...words, 'a')).toContain('a');
  });
});

describe('SearchStore query limits', () => {
  /** The MATCH expression a search sends to SQLite. */
  function matchExpression(query: string): string | undefined {
    const sent: unknown[] = [];
    const statement = {
      all: (match: unknown) => {
        sent.push(match);
        return [];
      },
      get: () => ({ count: 0 }),
      pluck: () => ({ get: () => 0 }),
    };
    const db = { prepare: () => statement } as unknown as Database.Database;
    new SearchStore(db, () => ({ stashes: [], total: 0 })).searchStashes(query);
    return sent[0] as string | undefined;
  }

  it('sends an ordinary query as it is', () => {
    expect(matchExpression('docker docker-compose a')).toBe('"docker"* "docker-compose"* "a"');
  });

  it('sends at most four words that match at the same place', () => {
    expect(matchExpression('a '.repeat(50))).toBe('"a" "a" "a" "a"');
    const digits = '1234567890';
    const prefixes = Array.from({ length: 9 }, (_, i) => digits.slice(0, i + 2));
    expect(matchExpression(prefixes.join(' '))).toBe(
      prefixes
        .slice(-4)
        .map((prefix) => `"${prefix}"*`)
        .join(' '),
    );
  });

  it.each([
    ['symbols SQLite indexes as words', '🤖-'],
    ['marks SQLite splits a word at', 'か\u3099'],
  ])('counts the parts of a word like SQLite: %s', (_case, unit) => {
    expect(matchExpression(unit.repeat(50))).toBeDefined();
    expect(matchExpression(unit.repeat(51))).toBeUndefined();
  });
});
