import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClawStashDB } from '../../db';
import { RULES } from '../rules/caps';

let db: ClawStashDB;

const create = (name: string, content = 'Hello', input: object = {}) =>
  db.createStash({ name, files: [{ filename: 'README.md', content }], ...input }).id;

/** Terms of one kind of a stash, with their weight. */
const terms = (id: string, kind: string) =>
  Object.fromEntries(
    db.knowledge.db
      .prepare(
        `SELECT term, weight FROM stash_terms WHERE kind = ?
         AND n = (SELECT n FROM stash_index WHERE stash_id = ?) ORDER BY term`,
      )
      .raw()
      .all(kind, id) as [string, number][],
  );
const row = (id: string) =>
  db.knowledge.db.prepare('SELECT * FROM stash_index WHERE stash_id = ?').get(id) as Record<
    string,
    unknown
  >;
const set = (id: string, column: string, value: unknown) =>
  db.knowledge.db.prepare(`UPDATE stash_index SET ${column} = ? WHERE stash_id = ?`).run(value, id);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-10T08:00:00.000Z'), toFake: ['Date'] });
  db = new ClawStashDB(':memory:');
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('write', () => {
  it('keeps what a name, the tags and the text say', () => {
    const id = create('Report — disks 2026-05', '# Disks\n\nAll at 192.0.2.7.', {
      tags: ['Storage'],
    });
    expect(row(id)).toMatchObject({
      version: 1,
      rules: RULES,
      head: 'report',
      sentence: 'All at 192.0.2.7.',
      indexed_at: '2026-05-10T08:00:00.000Z',
    });
    expect(terms(id, 'f')).toEqual({ 'Report — disks 2026-05': 1 });
    expect(terms(id, 'h')).toEqual({ report: 1 });
    expect(Object.values(terms(id, 's'))).toEqual([20260500]);
    expect(terms(id, 'n')).toEqual({ report: 1, disks: 1 });
    expect(terms(id, 't')).toEqual({ storage: 1 });
    expect(terms(id, 'a')).toEqual({ '192.0.2.7': 1 });
  });

  it('replaces the row and keeps its number', () => {
    const id = create('Caddy — proxy', 'At 192.0.2.7.', { tags: ['web'] });
    create('Other');
    const before = row(id);
    db.updateStash(id, { name: 'Router', tags: ['net'], files: [{ filename: 'a', content: '' }] });
    expect(row(id)).toMatchObject({ n: before.n, version: 2, head: 'router', sentence: '' });
    expect(terms(id, 'f')).toEqual({ Router: 1 });
    expect(terms(id, 't')).toEqual({ net: 1 });
    expect(terms(id, 'a')).toEqual({});
  });

  it('weighs a word by how few other stashes have it', () => {
    create('One', 'zebra harbour common');
    create('Two', 'harbour common');
    create('Three', 'common');
    const id = create('Four', 'zebra zebra harbour common');
    const { zebra, harbour, common } = terms(id, 'w');
    expect(zebra).toBeGreaterThan(harbour);
    expect(harbour).toBeGreaterThan(common);
  });

  it('leaves out a word no other stash has, but the rest counts less for it', () => {
    const sum = (id: string) =>
      Object.values(terms(id, 'w')).reduce((all, weight) => all + weight ** 2, 0);
    for (let i = 0; i < 6; i++) create(`${i}`, 'zebra');
    for (let i = 6; i < 12; i++) create(`${i}`, 'other');
    expect(sum(create('A', 'zebra'))).toBeCloseTo(1, 2);
    const id = create('A', 'zebra alone lonely');
    expect(Object.keys(terms(id, 'w'))).toEqual(['zebra']);
    expect(sum(id)).toBeLessThan(0.1);
  });

  it('keeps 100 words, and cuts a long address', () => {
    const word = (i: number) => `word${i}`;
    const text = Array.from({ length: 250 }, (_, i) => word(i)).join(' ');
    const long = `/srv/${'x'.repeat(300)}`;
    create('One', text);
    create('Two');
    const id = create('Three', `${long} ${text}`);
    expect(Object.keys(terms(id, 'w'))).toHaveLength(100);
    expect(Object.keys(terms(id, 'a'))).toEqual([long.slice(0, 120)]);
  });

  it.each([
    ['no text', '', ''],
    ['only signs', '— "*" (', '!!! 🙂 ---'],
    ['signs of the search', '"a" OR NEAR(b) * ^c {d}:', '"" AND NOT col:x'],
    ['a NUL character', 'na\0me', 'te\0xt'],
    ['one letter', 'x', 'y'],
  ])('takes a stash with %s', (_what, name, content) => {
    const errors = vi.spyOn(console, 'error');
    const id = create(name, content);
    const bare = db.createStash({ name, files: [] }).id;
    expect(db.knowledge.index.stale()).toEqual([]);
    expect(db.knowledge.index.untied()).toEqual([]);
    expect(row(id).version).toBe(1);
    expect(row(bare).sentence).toBe('');
    expect(errors).not.toHaveBeenCalled();
  });

  it('counts a word once for a caller that writes many', () => {
    const a = create('One', 'zebra');
    const b = create('Two', 'zebra');
    const uses = new Map<string, number>();
    db.knowledge.index.write(db.getStash(a)!, uses);
    expect(uses.get('zebra')).toBe(2);
    db.knowledge.index.write(db.getStash(b)!, uses.set('zebra', 1));
    expect(terms(b, 'w')).toEqual({});
  });
});

describe('what is left to do', () => {
  it('a stash without a row, of another version or of older rules is stale', () => {
    const { index } = db.knowledge;
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((name) => create(name));
    expect(index.stale()).toEqual([]);
    db.knowledge.db.prepare('DELETE FROM stash_index WHERE stash_id = ?').run(a);
    set(b, 'version', 7);
    set(c, 'rules', RULES - 1);
    // Written by a newer server on the same file: its rows stay.
    set(d, 'rules', RULES + 1);
    expect(index.stale()).toEqual([a, b, c]);
    expect([a, b, c, d].map((id) => index.isStale(id))).toEqual([true, true, true, false]);
    expect(index.isStale('gone')).toBe(false);
  });

  it('ties are to be computed after an index without them, and when the store has changed its size', () => {
    const { index } = db.knowledge;
    const ids = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => create(name));
    for (const id of ids) set(id, 'tied_n', 6);
    expect(index.outgrown()).toEqual([]);
    set(ids[0], 'tied_n', 0);
    set(ids[1], 'tied_n', 4);
    set(ids[2], 'tied_n', 5);
    set(ids[3], 'tied_n', 11);
    set(ids[4], 'tied_n', 12);
    expect(index.untied()).toEqual([ids[0]]);
    expect(index.isUntied(ids[0])).toBe(true);
    expect(index.isUntied(ids[1])).toBe(false);
    expect(index.outgrown()).toEqual([ids[1], ids[4]]);
  });

  it('knows what was written before and since a date', () => {
    const { index } = db.knowledge;
    const a = create('A');
    vi.setSystemTime(new Date('2026-05-11T08:00:00.000Z'));
    const b = create('B');
    set(a, 'tied_n', 2);
    expect(index.writtenBefore('2026-05-11T08:00:00.000Z')).toEqual([a]);
    expect(index.isWrittenBefore(a, '2026-05-11T08:00:00.000Z')).toBe(true);
    expect(index.isWrittenBefore(b, '2026-05-11T08:00:00.000Z')).toBe(false);
    expect(index.isWrittenSince('2026-05-10T09:00:00.000Z')).toBe(true);
    expect(index.isWrittenSince('2026-05-12T08:00:00.000Z')).toBe(false);
    db.deleteStash(b);
    expect(index.isWrittenSince('2026-05-12T08:00:00.000Z')).toBe(true);
  });
});

it('nothing is left after a clear or of a deleted stash', () => {
  const count = () =>
    ['stash_index', 'stash_terms', 'stash_ties', 'stash_facts'].map((table) =>
      db.knowledge.db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(),
    );
  const table = '| Host | Port |\n|---|---|\n| proxy | 443 |';
  const a = create('Caddy — setup', table, { tags: ['caddy'] });
  const b = create('Caddy — notes', `As in Caddy — setup.\n\n${table}`, { tags: ['caddy'] });
  expect(count()).not.toContain(0);
  db.deleteStash(a);
  db.deleteStash(b);
  expect(count()).toEqual([0, 0, 0, 0]);
  create('Caddy — setup', table);
  db.knowledge.index.clear();
  expect(count()).toEqual([0, 0, 0, 0]);
});
