import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClawStashDB } from '../../db';
import { NameIndex } from '../name-index';

describe('names in a text', () => {
  const named = (names: Record<string, string>, text: string) => {
    const index = new NameIndex();
    for (const [id, name] of Object.entries(names)) index.set(id, name);
    return Object.fromEntries(index.namedIn(text));
  };

  it('finds a whole name, or its head', () => {
    const names = { a: 'Harbour — tide table', b: 'Lighthouse — lamps' };
    expect(named(names, 'See Harbour — tide table.')).toEqual({ a: 'full' });
    expect(named(names, 'the harbour (tide table)')).toEqual({ a: 'full' });
    expect(named(names, 'The harbour and the lighthouse.')).toEqual({ a: 'head', b: 'head' });
    expect(named(names, 'harbours')).toEqual({});
    expect(named(names, '')).toEqual({});
  });

  it('takes a head after "stash" for the stash', () => {
    const names = { a: 'Harbour — tide table' };
    expect(named(names, 'in stash "Harbour"')).toEqual({ a: 'full' });
    expect(named(names, 'The harbour, see the stash Harbour, the harbour')).toEqual({ a: 'full' });
  });

  it('takes one word for a thing first, and nothing from a short name', () => {
    expect(named({ a: 'Harbour' }, 'harbour')).toEqual({ a: 'head' });
    expect(named({ a: 'Tide', b: 'A B' }, 'tide, a b, stash tide')).toEqual({});
  });

  it('passes over case, signs and other ways to write a letter', () => {
    expect(named({ a: "The_Harbour's `Log`" }, 'THE HARBOURS LOG')).toEqual({});
    expect(named({ a: "The Harbour's `Log`" }, 'THE   HARBOUR’S **LOG**')).toEqual({ a: 'full' });
    expect(named({ a: 'Hafen Übersicht' }, 'hafen u\u0308bersicht')).toEqual({ a: 'full' });
  });

  it('a name of several stashes tells none of them', () => {
    const index = new NameIndex();
    index.set('a', 'Harbour log');
    index.set('b', 'Harbour log');
    expect(index.namedIn('harbour log').size).toBe(0);
    index.set('b', 'Lighthouse log');
    expect([...index.namedIn('harbour log, lighthouse log').keys()]).toEqual(['a', 'b']);
    expect(index.size).toBe(2);
    index.set('c', 'Harbour log');
    index.delete('a');
    expect([...index.namedIn('harbour log, lighthouse log').keys()]).toEqual(['c', 'b']);
    index.delete('b');
    expect([...index.namedIn('harbour log, lighthouse log').keys()]).toEqual(['c']);
    expect(index.size).toBe(1);
  });

  it('finds a name within another one', () => {
    const names = { a: 'Harbour log', b: 'Harbour log of May' };
    expect(named(names, 'harbour log of may')).toEqual({ a: 'full', b: 'full' });
  });
});

describe('mentions', () => {
  let db: ClawStashDB;
  const create = (name: string, content = '') =>
    db.createStash({ name, files: [{ filename: 'README.md', content }] }).id;
  /** Stashes the text of this one names. */
  const named = (id: string, from = db) =>
    from.knowledge.db
      .prepare(
        `SELECT t.term FROM stash_terms t JOIN stash_index i ON i.n = t.n
         WHERE t.kind = 'm' AND i.stash_id = ? ORDER BY t.term`,
      )
      .pluck()
      .all(id);

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-05-10T08:00:00.000Z'), toFake: ['Date'] });
    db = new ClawStashDB(':memory:');
  });
  afterEach(() => {
    db.close();
    vi.useRealTimers();
  });
  const later = () => vi.setSystemTime(Date.now() + 1000);

  it('are found whichever stash comes first', () => {
    const early = create('Early', 'See harbour log.');
    later();
    const harbour = create('Harbour log', 'Its own name, harbour log, does not count.');
    later();
    const late = create('Late', 'See harbour log.');
    expect(named(early)).toEqual([harbour]);
    expect(named(late)).toEqual([harbour]);
    expect(named(harbour)).toEqual([]);
  });

  it('follow a new name', () => {
    const old = create('Old', 'harbour log');
    const next = create('Next', 'lighthouse log');
    later();
    const id = create('Harbour log');
    expect([named(old), named(next)]).toEqual([[id], []]);
    later();
    db.updateStash(id, { name: 'Lighthouse log' });
    expect([named(old), named(next)]).toEqual([[], [id]]);
  });

  it('follow a delete, also when another stash takes the name', () => {
    const first = create('Harbour log');
    const text = create('Text', 'harbour log');
    expect(named(text)).toEqual([first]);
    later();
    db.deleteStash(first);
    const second = create('Harbour log');
    expect(named(text)).toEqual([second]);
    later();
    db.updateStash(text, { description: 'Still about it.' });
    expect(named(text)).toEqual([second]);
  });

  it('of a new name are looked for in up to a million characters', () => {
    const long = `harbour log\n${'tide '.repeat(80_000)}`;
    const texts = [1, 2, 3, 4].map((i) => create(`Text ${i}`, long));
    later();
    const id = create('Harbour log');
    expect(texts.map((text) => named(text).length).sort()).toEqual([0, 1, 1, 1]);
    // A write of the text itself reads it whatever the others say.
    for (const text of texts) db.updateStash(text, { description: 'Again.' });
    expect(texts.map((text) => named(text))).toEqual(Array(4).fill([id]));
  });

  it('are not looked for when a new name is too short to be found', () => {
    create('Text', 'stash tide, a b');
    vi.spyOn(db.knowledge.ties, 'compute').mockImplementation(() => {});
    const prepare = vi.spyOn(db.knowledge.db, 'prepare');
    const lookups = () =>
      prepare.mock.calls.filter(([sql]) => sql.startsWith('SELECT c.c0 FROM stashes_fts')).length;
    later();
    create('Tide');
    create('A B');
    expect(lookups()).toBe(0);
    create('Harbour');
    expect(lookups()).toBeGreaterThan(0);
  });

  it('of a long name are looked up by its first words and compared whole', () => {
    const start = 'one two three four five six seven eight nine ten eleven twelve';
    const [whole, half] = [`${start} thirteen`, start].map((text) => create('Text', text));
    later();
    const all = vi.spyOn(Object.getPrototypeOf(db.knowledge.db.prepare('SELECT 1')), 'all');
    const id = create(`${start} thirteen`);
    const phrases = all.mock.calls.flatMap(([match]) => /: "(.*)"$/.exec(String(match))?.[1] ?? []);
    all.mockRestore();
    expect(phrases).toContain(start);
    expect(Math.max(...phrases.map((phrase) => phrase.split(' ').length))).toBe(12);
    expect([named(whole), named(half)]).toEqual([[id], []]);
  });

  it('see a name that another process has written', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'mentions-'));
    const [one, two] = [1, 2].map(() => new ClawStashDB(join(dir, 'test.db')));
    try {
      const files = [{ filename: 'a.md', content: 'harbour log' }];
      one.createStash({ name: 'First', files });
      const harbour = two.createStash({ name: 'Harbour log', files: [] }).id;
      const { id } = one.createStash({ name: 'Second', files });
      expect(named(id, one)).toEqual([harbour]);
      two.updateStash(harbour, { name: 'Lighthouse log' });
      one.updateStash(id, { description: 'Again.' });
      expect(named(id, one)).toEqual([]);
    } finally {
      one.close();
      two.close();
      rmSync(dir, { recursive: true });
    }
  });
});
