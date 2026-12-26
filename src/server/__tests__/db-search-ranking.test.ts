import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ClawStashDB } from '../db';
import { matchAny, parseQuery } from '../stores/_search-query';

/** Which stash comes first, and what a search does when none holds every word. */
describe('ClawStashDB searchStashes ranking', () => {
  let db: ClawStashDB;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T00:00:00Z') });
    db = new ClawStashDB(':memory:');
  });

  afterEach(() => {
    db.close();
    vi.useRealTimers();
  });

  /** One second later than the one before, so that "newer" is defined. */
  function create(
    name: string,
    content = 'nothing of interest',
    more: { description?: string; tags?: string[]; filename?: string } = {},
  ) {
    vi.advanceTimersByTime(1000);
    const { filename = 'notes.txt', ...rest } = more;
    return db.createStash({ name, ...rest, files: [{ filename, content }] });
  }

  const names = (query: string, options?: Parameters<ClawStashDB['searchStashes']>[1]) =>
    db.searchStashes(query, options).stashes.map((s) => s.name);

  describe('weights', () => {
    it('counts the name most, then description and tags, file names, text', () => {
      create('in the text', 'caddy');
      create('in the file name', undefined, { filename: 'caddy.txt' });
      create('in the tags', undefined, { tags: ['caddy'] });
      create('caddy');
      for (let i = 0; i < 6; i++) create(`filler ${i}`);
      expect(names('caddy')).toEqual(['caddy', 'in the tags', 'in the file name', 'in the text']);
    });

    it('puts a name before a text that repeats the word', () => {
      create('Reverse proxy', 'one entry per host');
      create('Weekly report', 'the proxy restarted, the proxy recovered, the proxy is fine');
      for (let i = 0; i < 6; i++) create(`filler ${i}`);
      expect(names('proxy')).toEqual(['Reverse proxy', 'Weekly report']);
    });

    it('counts a description like tags', () => {
      create('by description', undefined, { description: 'caddy' });
      create('by tag', undefined, { tags: ['caddy'] });
      for (let i = 0; i < 6; i++) create(`filler ${i}`);
      const [a, b] = db.searchStashes('caddy').stashes;
      expect(a.relevance).toBeGreaterThan(0);
      expect(a.relevance).toBeCloseTo(b.relevance, 6);
    });
  });

  describe('equal ranks', () => {
    it('shows the newer stash first', () => {
      const old = create('twin a', 'caddy');
      create('twin b', 'caddy');
      create('twin c', 'caddy');
      expect(names('caddy')).toEqual(['twin c', 'twin b', 'twin a']);
      vi.advanceTimersByTime(1000);
      db.updateStash(old.id, { description: '' });
      db.updateStash(old.id, { files: [{ filename: 'notes.txt', content: 'caddy ' }] });
      expect(names('caddy')).toEqual(['twin a', 'twin c', 'twin b']);
    });

    it('keeps the order across pages', () => {
      for (let i = 0; i < 7; i++) create(`twin ${i}`, 'caddy');
      const pages = [1, 2, 3, 4].map((page) => names('caddy', { limit: 2, page }));
      expect(pages.map((page) => page.length)).toEqual([2, 2, 2, 1]);
      expect(pages.flat()).toEqual(names('caddy'));
    });
  });

  describe('any-word fallback', () => {
    it('is not used while a stash holds every word', () => {
      create('both', 'caddy with an upload limit');
      create('one', 'caddy only');
      const r = db.searchStashes('caddy upload');
      expect(r).toMatchObject({ total: 1, match: 'all' });
      expect(r.stashes.map((s) => s.name)).toEqual(['both']);
    });

    it('finds the stashes that hold at least one word', () => {
      create('first', 'caddy only');
      create('second', 'keycloak only');
      create('third');
      const r = db.searchStashes('caddy keycloak');
      expect(r).toMatchObject({ total: 2, match: 'any' });
      expect(r.stashes.map((s) => s.name).sort()).toEqual(['first', 'second']);
      expect(r.stashes[0].relevance).toBeGreaterThan(0);
      expect(r.stashes[0].snippets?.file_content).toContain('**');
    });

    it('needs at least two words', () => {
      create('first', 'caddy');
      expect(db.searchStashes('missing')).toEqual({
        stashes: [],
        total: 0,
        query: 'missing',
        match: 'all',
      });
      // One word with punctuation inside stays a phrase.
      expect(db.searchStashes('caddy.missing')).toMatchObject({ total: 0, match: 'all' });
    });

    it('is empty when no stash holds any of the words', () => {
      create('first', 'caddy');
      expect(db.searchStashes('missing absent')).toMatchObject({
        stashes: [],
        total: 0,
        match: 'any',
      });
    });

    it('says nothing about the match when there was no search', () => {
      expect(db.searchStashes('  ')).not.toHaveProperty('match');
      expect(db.searchStashes('...')).not.toHaveProperty('match');
    });

    it('puts the rare word before common ones, one of them in the name', () => {
      const text = 'word '.repeat(30);
      create('the answer', `${text} kestrel ${text}`);
      for (let i = 0; i < 6; i++) create(`report ${i}`, `server status ${text}`);
      for (let i = 0; i < 9; i++) create(`filler ${i}`, text);
      const r = db.searchStashes('server report kestrel status');
      expect(r).toMatchObject({ total: 7, match: 'any' });
      expect(r.stashes[0].name).toBe('the answer');
    });

    it('keeps the hits of the shortest of the words that extend each other', () => {
      create('short', '12');
      create('long', '1234567');
      expect(names('12 123 1234 12345 123456 1234567 missing').sort()).toEqual(['long', 'short']);
    });

    it('looks for at most four words that match at the same place', () => {
      const sent = (query: string) => matchAny(parseQuery(query), () => 1, 1);
      expect(sent('12345 1234 123 12 123456 other')).toBe(
        '"12"* OR "123"* OR "1234"* OR "12345"* OR "other"*',
      );
      expect(sent('a '.repeat(50))).toBe('"a" OR "a" OR "a" OR "a"');
    });

    it('applies the tag and archived filters to both searches', () => {
      create('both words', 'caddy keycloak', { tags: ['other'] });
      create('tagged', 'caddy', { tags: ['kept'] });
      const archived = create('archived', 'keycloak', { tags: ['kept'] });
      db.archiveStash(archived.id, true);

      expect(names('caddy keycloak')).toEqual(['both words']);
      // With the filter no stash holds both.
      const tagged = db.searchStashes('caddy keycloak', { tag: 'kept' });
      expect(tagged).toMatchObject({ total: 2, match: 'any' });
      const live = db.searchStashes('caddy keycloak', { tag: 'kept', archived: false });
      expect(live.total).toBe(1);
      expect(live.stashes.map((s) => s.name)).toEqual(['tagged']);
      expect(names('caddy keycloak', { archived: true })).toEqual(['archived']);
    });

    it('pages like the first search', () => {
      for (let i = 0; i < 5; i++) create(`stash ${i}`, i % 2 ? 'caddy' : 'keycloak');
      const page = (n: number) => db.searchStashes('caddy keycloak', { limit: 2, page: n });
      const pages = [page(1), page(2), page(3)];
      expect(pages.map((r) => r.stashes.length)).toEqual([2, 2, 1]);
      expect(pages.every((r) => r.total === 5 && r.match === 'any')).toBe(true);
      expect(pages.flatMap((r) => r.stashes.map((s) => s.name))).toEqual(names('caddy keycloak'));
    });

    it('does not start on a page after the last one', () => {
      create('both', 'caddy keycloak');
      create('one', 'caddy');
      const r = db.searchStashes('caddy keycloak', { page: 2 });
      expect(r).toMatchObject({ stashes: [], total: 1, match: 'all' });
    });
  });
});
