import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ClawStashDB } from '../db';

/**
 * Characterization tests for searchStashes / FTS5 / LIKE fallback (refs #144).
 *
 * Written before the SearchStore split so the upcoming refactor cannot
 * regress:
 *
 * - FTS5 MATCH path with BM25 ranking (`relevance > 0`)
 * - Prefix match (`pyth` -> `python`)
 * - Special-character handling (no throw)
 * - Words with punctuation inside match as a phrase (#850)
 * - LIKE-fallback path when buildFtsQuery returns an empty string
 * - Filter combinations (tag, archived)
 * - Bounded work on texts with many matches
 *
 * Weights, any-word fallback and order: `db-search-ranking.test.ts`; the places
 * of a hit: `db-search-places.test.ts`.
 */
function makeDb(): ClawStashDB {
  return new ClawStashDB(':memory:');
}

describe('ClawStashDB searchStashes', () => {
  let db: ClawStashDB;

  beforeEach(() => {
    db = makeDb();
  });

  afterEach(() => {
    db.close();
  });

  describe('FTS5 BM25 path', () => {
    it('finds a stash by exact word match in name', () => {
      db.createStash({
        name: 'kubernetes-pod-spec',
        files: [{ filename: 'pod.yaml', content: 'kind: Pod' }],
      });
      db.createStash({
        name: 'unrelated',
        files: [{ filename: 'x.txt', content: 'lorem ipsum' }],
      });
      const r = db.searchStashes('kubernetes');
      expect(r.total).toBeGreaterThanOrEqual(1);
      expect(r.stashes.some((s) => s.name === 'kubernetes-pod-spec')).toBe(true);
    });

    it('finds a stash by word match in file content', () => {
      db.createStash({
        name: 'silent',
        files: [{ filename: 'src.py', content: 'def hardcore_search(): return 42' }],
      });
      const r = db.searchStashes('hardcore');
      expect(r.total).toBeGreaterThanOrEqual(1);
      expect(r.stashes.some((s) => s.name === 'silent')).toBe(true);
    });

    it('supports prefix matching (2+ char prefix gets a star)', () => {
      db.createStash({
        name: 'python-notes',
        files: [{ filename: 'a.py', content: 'print()' }],
      });
      const r = db.searchStashes('pyth');
      expect(r.total).toBeGreaterThanOrEqual(1);
      expect(r.stashes.some((s) => s.name === 'python-notes')).toBe(true);
    });

    it('returns relevance scores on hits', () => {
      db.createStash({
        name: 'rocket science',
        description: 'about rockets',
        files: [{ filename: 'a.txt', content: 'rockets are cool' }],
      });
      const r = db.searchStashes('rocket');
      expect(r.stashes.length).toBeGreaterThan(0);
      // FTS5 BM25 returns negative ranks; the DB layer applies Math.abs
      expect(r.stashes[0].relevance).toBeGreaterThan(0);
    });

    it('ranks tighter matches higher than looser ones', () => {
      db.createStash({
        name: 'unrelated',
        description: 'random',
        files: [{ filename: 'a.txt', content: 'a passing mention of kubernetes here' }],
      });
      db.createStash({
        name: 'kubernetes deep dive',
        description: 'all about kubernetes',
        files: [
          { filename: 'k.md', content: 'kubernetes kubernetes kubernetes deployment manifest' },
        ],
      });
      const r = db.searchStashes('kubernetes');
      expect(r.stashes.length).toBe(2);
      // first hit should be the deep dive (more matches in indexed columns)
      expect(r.stashes[0].name).toBe('kubernetes deep dive');
      expect(r.stashes[0].relevance).toBeGreaterThan(r.stashes[1].relevance);
    });

    it('returns empty result for empty query (buildFtsQuery returns "")', () => {
      db.createStash({
        name: 'whatever',
        files: [{ filename: 'a.txt', content: 'x' }],
      });
      const r = db.searchStashes('');
      expect(r).toEqual({ stashes: [], total: 0, query: '' });
    });

    it('returns empty result for query made entirely of FTS-special chars', () => {
      db.createStash({
        name: 'whatever',
        files: [{ filename: 'a.txt', content: 'x' }],
      });
      // No word holds a token, and FTS5 ignores strings without one
      const r = db.searchStashes('()+-*"');
      expect(r.total).toBe(0);
      expect(r.stashes).toEqual([]);
    });

    it('strips FTS5 operator characters from the query without throwing', () => {
      db.createStash({
        name: 'specialchars',
        files: [{ filename: 'a.txt', content: 'searchable content here' }],
      });
      // Operators / quotes / parens never reach FTS5 MATCH as syntax, so the
      // expression cannot be malformed and the search cannot throw.
      expect(() => {
        db.searchStashes('"" + () - * ^ ~');
      }).not.toThrow();
      // A query with only operators holds no token and therefore yields an
      // empty result set (not a thrown error).
      const r = db.searchStashes('"" + () - * ^ ~');
      expect(r.total).toBe(0);
    });

    it('respects tag filter', () => {
      db.createStash({
        name: 'a',
        tags: ['keep'],
        files: [{ filename: 'a.txt', content: 'match' }],
      });
      db.createStash({
        name: 'b',
        tags: ['skip'],
        files: [{ filename: 'b.txt', content: 'match' }],
      });
      const r = db.searchStashes('match', { tag: 'keep' });
      expect(r.total).toBe(1);
      expect(r.stashes[0].name).toBe('a');
    });

    it('tag filters match tags containing a double quote or backslash', () => {
      // Both characters are valid in a tag but JSON-escaped in the column.
      for (const tag of ['say "hi"', 'C:\\dir']) {
        const s = db.createStash({
          name: tag,
          tags: [tag],
          files: [{ filename: 'a.txt', content: 'match' }],
        });
        expect(db.listStashes({ tag }).stashes.map((x) => x.id)).toEqual([s.id]);
        expect(db.searchStashes('match', { tag }).stashes.map((x) => x.id)).toEqual([s.id]);
        const graph = db.getStashGraph({ tag });
        expect(graph.nodes.filter((n) => n.type === 'stash').map((n) => n.id)).toEqual([s.id]);
        expect(db.getTagGraph({ tag }).nodes.map((n) => n.tag)).toEqual([tag]);
      }
    });

    it('respects archived filter', () => {
      const a = db.createStash({
        name: 'live',
        files: [{ filename: 'a.txt', content: 'sharedword' }],
      });
      const b = db.createStash({
        name: 'archived',
        files: [{ filename: 'b.txt', content: 'sharedword' }],
      });
      db.archiveStash(b.id, true);

      const onlyLive = db.searchStashes('sharedword', { archived: false });
      expect(onlyLive.total).toBe(1);
      expect(onlyLive.stashes[0].id).toBe(a.id);

      const onlyArchived = db.searchStashes('sharedword', { archived: true });
      expect(onlyArchived.total).toBe(1);
      expect(onlyArchived.stashes[0].id).toBe(b.id);
    });

    it('does not include the FTS sentinel U+E000 / U+E001 in snippets', () => {
      db.createStash({
        name: 'snippety',
        files: [{ filename: 'a.txt', content: 'the rocket flew far and fast' }],
      });
      const r = db.searchStashes('rocket');
      const json = JSON.stringify(r.stashes);
      // Public marker
      expect(json).toContain('**');
      // Private-use sentinels must never leak
      expect(json).not.toContain('');
      expect(json).not.toContain('');
    });
  });

  describe('words with punctuation inside (#850)', () => {
    const CONTENT = [
      'proxy for ai.example.com behind caddy',
      'listens on 192.0.2.10 only',
      'pinned to 2.11.9 for now',
      'runs on web-01 with docker-compose installed',
    ].join('\n');

    /**
     * Names of the stashes that hold every word, sorted: these tests are about
     * matching, not about ranking or the any-word fallback.
     */
    const search = (query: string) => {
      const { stashes, match } = db.searchStashes(query);
      return match === 'any' ? [] : stashes.map((s) => s.name).sort();
    };

    beforeEach(() => {
      db.createStash({ name: 'target', files: [{ filename: 'notes.md', content: CONTENT }] });
      // Holds the parts of every query below, but never next to each other.
      db.createStash({
        name: 'decoy',
        files: [
          {
            filename: 'decoy.md',
            content: 'ai com example 192 2 0 10 2 9 11 compose docker web x 01 yml',
          },
        ],
      });
    });

    it.each([
      ['host name', 'ai.example.com'],
      ['IPv4 address', '192.0.2.10'],
      ['version number', '2.11.9'],
      ['hyphenated word', 'docker-compose'],
      ['hyphenated word with a number', 'web-01'],
    ])('finds a %s as one phrase and marks it whole in the snippet', (_kind, query) => {
      const r = db.searchStashes(query);
      expect(r.stashes.map((s) => s.name)).toEqual(['target']);
      expect(r.total).toBe(1);
      expect(r.stashes[0].snippets?.file_content).toContain(`**${query}**`);
    });

    it('finds a file name and marks it in the filenames snippet', () => {
      db.createStash({
        name: 'stack',
        files: [{ filename: 'docker-compose.yml', content: 'services: {}' }],
      });
      const r = db.searchStashes('docker-compose.yml');
      expect(r.stashes.map((s) => s.name)).toEqual(['stack']);
      expect(r.stashes[0].snippets?.filenames).toBe('**docker-compose.yml**');
    });

    it('matches the last part as a prefix, except when it is one character', () => {
      expect(search('ai.exam')).toEqual(['target']);
      expect(search('192.0.2.10')).toEqual(['target']);
      // `1*` would scan every term starting with 1, so it is an exact part.
      expect(search('192.0.2.1')).toEqual([]);
    });

    it('ignores punctuation around a word and combines words with AND', () => {
      expect(search('(ai.example.com), "caddy"!')).toEqual(['target']);
      expect(search('caddy - docker-compose')).toEqual(['target']);
      expect(search('ai.example.com missingword')).toEqual([]);
    });

    it.each(['...', '- . /', '"', '"" \'\'', '?=', '\u0000', '\uE000\uE001'])(
      'returns nothing for the punctuation-only query %j',
      (query) => {
        expect(db.searchStashes(query)).toEqual({ stashes: [], total: 0, query });
      },
    );

    it('treats FTS5 syntax in user input as plain text', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        for (const query of [
          'caddy" OR "decoy',
          'caddy NOT missingword',
          'NEAR(caddy proxy)',
          'name:decoy',
          '^caddy AND',
          'caddy\u0000"decoy',
        ]) {
          expect(search(query), query).toEqual([]);
        }
        expect(search('caddy?')).toEqual(['target']);
        // The LIKE fallback only runs (and warns) on an FTS5 syntax error.
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });

    it('strips the snippet sentinels from a query', () => {
      expect(search('cad\uE000dy\uE001')).toEqual(['target']);
    });

    it('keeps a word with combining marks together', () => {
      db.createStash({
        name: 'accents',
        files: [{ filename: 'a.txt', content: 'man\u0303ana' }],
      });
      expect(search('man\u0303a')).toEqual(['accents']);
    });

    it('keeps a word made only of newer symbols in the query', () => {
      // SQLite's tokenizer indexes them as words, unlike `\p{L}` / `\p{N}`.
      db.createStash({ name: 'robot', files: [{ filename: 'a.txt', content: '🤖 generated' }] });
      expect(search('🤖')).toEqual(['robot']);
      expect(search('🤖 generated')).toEqual(['robot']);
      expect(search('caddy 🤖')).toEqual([]);
    });

    it('counts the parts of a word against the token limit', () => {
      const parts = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`).join('.');
      db.createStash({ name: 'long', files: [{ filename: 'a.txt', content: parts(60) }] });
      expect(search(parts(50))).toEqual(['long']);
      expect(search(parts(51))).toEqual([]);
    });
  });

  describe('texts with many matches', () => {
    // Generous for a slow CI machine: each of these takes a few milliseconds,
    // and seconds as soon as the work grows with the square of the matches. Keep
    // the texts this small: a search cannot be interrupted, so with a larger one
    // a regression would hang the run instead of failing it.
    const LIMIT_MS = 500;
    const digits = '1234567890'.repeat(5);
    const prefixes = Array.from({ length: 49 }, (_, i) => digits.slice(0, i + 2)).join(' ');
    const repeated = Array<string>(50).fill('a').join(' ');

    it.each([
      ['one word', 'a', 'a', 20_000],
      ['a repeated word', repeated, 'a', 300],
      ['words that extend each other', prefixes, digits, 300],
    ])('answers a query for %s quickly', (_case, query, word, count) => {
      db.createStash({
        name: 'dense',
        files: [{ filename: 'f.txt', content: Array<string>(count).fill(word).join(' ') }],
      });
      const start = performance.now();
      const r = db.searchStashes(query);
      const elapsed = performance.now() - start;

      expect(r.total).toBe(1);
      expect(r.stashes[0].snippets?.file_content).toBe(
        `${Array<string>(64).fill(`**${word}**`).join(' ')}…`,
      );
      expect(elapsed).toBeLessThan(LIMIT_MS);
    });

    it.each([
      ['a repeated word', repeated],
      ['words that extend each other', prefixes],
    ])('stays quick when it falls back to any word: %s', (_case, query) => {
      const content = Array<string>(20_000)
        .fill(query === repeated ? 'a' : digits)
        .join(' ');
      db.createStash({ name: 'dense', files: [{ filename: 'f.txt', content }] });
      db.createStash({ name: 'other', files: [{ filename: 'f.txt', content: 'x' }] });
      const words = query.split(' ').slice(0, 48).join(' ');
      const start = performance.now();
      const r = db.searchStashes(`${words} missing`);
      expect(performance.now() - start).toBeLessThan(LIMIT_MS);
      expect(r).toMatchObject({ total: 1, match: 'any' });
    });

    it('covers every indexed field, not only the file content', () => {
      db.createStash({
        name: 'dense',
        description: Array<string>(20_000).fill('a').join(' '),
        files: [{ filename: 'f.txt', content: 'x' }],
      });
      const start = performance.now();
      const r = db.searchStashes('a');
      expect(performance.now() - start).toBeLessThan(LIMIT_MS);
      expect(r.stashes[0].snippets?.description).toMatch(/^\*\*a\*\* .*…$/);
    });

    it('finds the same stashes however often a word is repeated', () => {
      db.createStash({ name: 'both', files: [{ filename: 'f.txt', content: 'alpha beta' }] });
      db.createStash({ name: 'one', files: [{ filename: 'f.txt', content: 'alpha alpha' }] });
      const names = (query: string) => db.searchStashes(query).stashes.map((s) => s.name);
      expect(names(`${'alpha '.repeat(20)}beta`)).toEqual(['both']);
      expect(names('alpha '.repeat(20)).sort()).toEqual(['both', 'one']);
    });
  });

  describe('snippet ambiguity (#75)', () => {
    it('does not emit ambiguous "****" when a match sits next to literal ** in content', () => {
      // User content contains literal "**" (markdown bold / **kwargs) directly
      // adjacent to a term that will be highlighted. Naive sentinel conversion
      // would produce "****kwargs**" — ambiguous markdown. The fix strips the
      // user's literal "**" so only the genuine highlight markers remain.
      db.createStash({
        name: 'kwargs-doc',
        files: [{ filename: 'a.py', content: 'pass the **kwargs along to the caller' }],
      });
      const r = db.searchStashes('kwargs');
      const snippet = r.stashes[0]?.snippets?.file_content ?? '';
      // A real highlight marker must be present
      expect(snippet).toContain('**');
      // …but never a run of three-or-more asterisks (the ambiguity #75 flags)
      expect(snippet).not.toMatch(/\*{3,}/);
    });
  });

  describe('pagination', () => {
    it('clamps invalid page/limit values to safe defaults', () => {
      db.createStash({
        name: 'paginated',
        files: [{ filename: 'a.txt', content: 'paginated content' }],
      });
      // Negative + zero should NOT throw an OFFSET error
      const r1 = db.searchStashes('paginated', { page: 0, limit: 0 });
      expect(r1.total).toBeGreaterThanOrEqual(1);
      const r2 = db.searchStashes('paginated', { page: -3, limit: -7 });
      expect(r2.total).toBeGreaterThanOrEqual(1);
    });

    it('honours limit', () => {
      for (let i = 0; i < 5; i++) {
        db.createStash({
          name: `multi-${i}`,
          files: [{ filename: 'a.txt', content: 'manymatches' }],
        });
      }
      const r = db.searchStashes('manymatches', { limit: 2 });
      expect(r.stashes).toHaveLength(2);
      expect(r.total).toBe(5);
    });
  });

  describe('buildFtsQuery escape behaviour', () => {
    // buildFtsQuery is private — we exercise it via searchStashes outcomes.
    it('drops 1-char tokens from prefix expansion to avoid expensive scans', () => {
      db.createStash({
        name: 'apple banana',
        files: [{ filename: 'a.txt', content: 'apple banana' }],
      });
      // The 'a' token cannot be 'a*' (would match everything); the longer
      // 'banana' token still matches.
      const r = db.searchStashes('a banana');
      expect(r.total).toBeGreaterThanOrEqual(1);
    });

    it('rejects queries with more than 50 tokens by returning empty', () => {
      db.createStash({
        name: 'tokenized',
        files: [{ filename: 'a.txt', content: 'tokenized content' }],
      });
      const many = Array.from({ length: 60 }, (_, i) => `tok${i}`).join(' ');
      const r = db.searchStashes(many);
      expect(r).toEqual({ stashes: [], total: 0, query: many });
    });

    it('rejects queries longer than 2000 chars by returning empty', () => {
      const longQuery = 'a'.repeat(2001);
      const r = db.searchStashes(longQuery);
      expect(r).toEqual({ stashes: [], total: 0, query: longQuery });
    });
  });
});
