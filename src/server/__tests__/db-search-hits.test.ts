import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StashListItem } from '../db';
import { ClawStashDB } from '../db';
import { SearchStore } from '../stores/search-store';

/** The hits of a search without their texts, as the map of a search takes them. */
describe('ClawStashDB searchHits', () => {
  let db: ClawStashDB;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T00:00:00Z') });
    db = new ClawStashDB(':memory:');
    const add = (name: string, content: string, tags: string[] = []) => {
      vi.advanceTimersByTime(1000);
      return db.createStash({ name, tags, files: [{ filename: 'a.md', content }] }).id;
    };
    for (let i = 0; i < 30; i++) add(`Note ${i}`, `caddy ${'and more '.repeat(i % 7)}`, ['ops']);
    add('Caddy on ai.example.com', 'proxy', ['ops', 'web']);
    add('Host list', 'ai example com, and ai.example.com', ['web']);
    add('Pythonic', 'nothing');
    db.archiveStash(add('Old caddy', 'gone', ['ops']), true);
  });
  afterEach(() => {
    db.close();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const listed = (query: string, tag?: string) => db.searchStashes(query, { tag, limit: 1000 });

  it.each([
    ['caddy', undefined, 32, 'all'],
    ['caddy', 'ops', 32, 'all'],
    ['caddy', 'web', 1, 'all'],
    ['pyth', undefined, 1, 'all'],
    ['ai.example.com', undefined, 2, 'all'],
    ['caddy proxy', undefined, 1, 'all'],
    ['caddy nothing', undefined, 33, 'any'],
    ['caddy nothing', 'web', 1, 'any'],
    ['absent', undefined, 0, 'all'],
    ['absent missing', undefined, 0, 'any'],
  ])('are those of the list, in its order: %s, tag %s', (query, tag, total, match) => {
    const list = listed(query, tag);
    const found = db.searchHits(query, { tag });
    expect([...found.hits.keys()]).toEqual(list.stashes.map(({ id }) => id));
    expect([found.hits.size, found.match]).toEqual([total, match]);
    expect([list.total, list.match]).toEqual([total, match]);
    const best = list.stashes[0]?.relevance;
    list.stashes.forEach(({ id, relevance }) => {
      expect(found.hits.get(id)).toBeCloseTo(relevance / best, 10);
    });
  });

  it('says how well each matches, the best one 1', () => {
    const quality = [...db.searchHits('caddy').hits.values()];
    expect(quality[0]).toBe(1);
    expect(quality).toEqual([...quality].sort((a, b) => b - a));
    expect(quality.at(-1)).toBeGreaterThan(0);
    expect(quality.at(-1)).toBeLessThan(0.7);
  });

  it.each(['', '   ', '...', 'x'.repeat(2001)])('is nothing without a word: %j', (query) => {
    expect(db.searchHits(query)).toEqual({ hits: new Map() });
    expect(listed(query)).toMatchObject({ total: 0 });
  });

  describe('when FTS5 refuses the query', () => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(SearchStore.prototype, 'buildFtsQuery').mockReturnValue([
        { match: '"caddy" AND (', terms: ['caddy'], isPrefix: false },
      ]);
    });

    it('are those that LIKE finds, all alike', () => {
      const list = listed('Caddy', 'web');
      expect(list.stashes).toHaveLength(1);
      const { hits, match } = db.searchHits('Caddy', { tag: 'web' });
      expect([...hits]).toEqual(list.stashes.map(({ id }) => [id, 1]));
      expect(match).toBe('all');
    });

    it('go on behind the longest page of the list', () => {
      const all = Array.from({ length: 1003 }, (_, i) => ({ id: `s${i}` }) as StashListItem);
      const { db: sqlite } = db.knowledge as { db: Database.Database };
      const store = new SearchStore(sqlite, ({ page = 1, limit = 50 }) => ({
        stashes: all.slice((page - 1) * limit, page * limit),
        total: all.length,
      }));
      expect([...store.searchHits('caddy').hits.keys()]).toEqual(all.map(({ id }) => id));
    });
  });
});
