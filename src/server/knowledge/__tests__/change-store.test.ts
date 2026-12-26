import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClawStashDB } from '../../db';

/** What changed since a date: which stashes, against which version, which values. */
let db: ClawStashDB;

const at = (day: number) => new Date(Date.UTC(2026, 4, day)).toISOString();
const on = (day: number) => vi.setSystemTime(new Date(at(day)));
const text = (content: string, filename = 'a.md') => ({ files: [{ filename, content }] });
const create = (day: number, name: string, content = 'Limit: 1 MB') => {
  on(day);
  return db.createStash({ name, ...text(content) }).id;
};
const write = (day: number, id: string, content: string) => {
  on(day);
  db.updateStash(id, text(content));
};
const changes = () => db.knowledge.changes;
const values = (id: string, day: number) =>
  changes()
    .one(id, at(day))
    ?.values.map(({ label, old, now }) => `${label}: ${old} → ${now}`);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(at(1)), toFake: ['Date'] });
  db = new ClawStashDB(':memory:');
  // Ties and map have no part in this.
  vi.spyOn(db.knowledge.ties, 'compute').mockImplementation(() => {});
  vi.spyOn(db.knowledge.map, 'belongs').mockReturnValue(new Map());
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('since', () => {
  it('lists new and changed stashes, newest first, and counts all', () => {
    const old = create(1, 'Old');
    const changed = create(1, 'Changed', '# Limit\n\nLimit: 1 MB');
    const fresh = create(4, 'New — page');
    write(5, changed, '# Limit\n\nLimit: 5 MB');
    vi.spyOn(db.knowledge.map, 'belongs').mockReturnValue(
      new Map([[changed, { id: old, sign: 'Old', why: '' }]]),
    );
    const { items, total } = changes().since(at(3), 10);
    expect(total).toBe(2);
    expect(items).toEqual([
      {
        id: changed,
        name: 'Changed',
        sign: 'Changed',
        kind: 'changed',
        at: at(5),
        from: 1,
        to: 2,
        values: [{ label: 'Limit', old: '1 MB', now: '5 MB' }],
        more: 0,
        file: 'a.md',
        line: 3,
        state: expect.any(String),
        main: old,
      },
      expect.objectContaining({ id: fresh, kind: 'new', from: null, to: 1, values: [], more: 0 }),
    ]);
    expect(items[1]).not.toHaveProperty('file');
    expect(changes().since(at(3), 1)).toEqual({ items: [items[0]], total: 2 });
    expect(changes().since(at(5), 10)).toEqual({ items: [], total: 0 });
  });

  it('a stash counts by its files: not by name, tags, state, links or archive', () => {
    const id = create(1, 'A');
    const other = create(1, 'B');
    on(5);
    db.updateStash(id, { name: 'AA', tags: ['x'], description: 'd' });
    db.setStashNotes(id, { state: 'Runs.', links: [{ to: other, as: 'see' }] });
    db.archiveStash(id, true);
    expect(changes().since(at(3), 10).total).toBe(0);
    expect(changes().one(id, at(3))).toBeNull();
  });

  it('a stash without files changed when it was created', () => {
    on(4);
    const { id } = db.createStash({ name: 'Empty', files: [] });
    expect(changes().since(at(3), 10).items).toMatchObject([{ id, kind: 'new', at: at(4) }]);
    expect(changes().since(at(5), 10).total).toBe(0);
  });

  it('a stash changed when a file went, and no more when the next write keeps all', () => {
    on(1);
    const files = ['a.md', 'b.md', 'c.md'].map((filename) => ({ filename, content: 'x' }));
    const { id } = db.createStash({ name: 'A', files });
    on(4);
    db.updateStash(id, { files: files.slice(1) });
    const gone = { id, kind: 'changed', at: at(4), from: 1, to: 2, values: [] };
    expect(changes().since(at(3), 10)).toMatchObject({ items: [gone], total: 1 });
    expect(changes().one(id, at(3))).not.toHaveProperty('file');
    expect(changes().one(id, at(3))).toMatchObject({ removed: ['a.md'] });
    expect(db.findStashes({ changed: { since: at(3), is: true } }).total).toBe(1);
    on(6);
    db.updateStash(id, { files: files.slice(1), name: 'B' });
    expect(changes().since(at(5), 10).total).toBe(0);
    on(7);
    db.updateStash(id, { files: [] });
    expect(changes().since(at(5), 10).items).toMatchObject([{ id, at: at(7), to: 4 }]);
  });

  it('takes a date in any form', () => {
    const id = create(1, 'A');
    write(5, id, 'Limit: 2 MB');
    for (const iso of ['2026-05-04', '2026-05-05T01:00:00+02:00', '2026-05-04T23:59:59Z']) {
      expect(changes().since(iso, 10).total, iso).toBe(1);
    }
    expect(changes().since('2026-05-05T03:00:00+02:00', 10).total).toBe(0);
  });
});

describe('the version live at the date', () => {
  it('is the newest one that had begun', () => {
    const id = create(1, 'A');
    write(3, id, 'Limit: 2 MB');
    write(5, id, 'Limit: 3 MB');
    write(7, id, 'Limit: 4 MB');
    expect(values(id, 2)).toEqual(['Limit: 1 MB → 4 MB']);
    expect(values(id, 3)).toEqual(['Limit: 2 MB → 4 MB']);
    expect(values(id, 6)).toEqual(['Limit: 3 MB → 4 MB']);
    expect(changes().one(id, at(6))).toMatchObject({ from: 3, to: 4 });
    expect(changes().one(id, at(7))).toBeNull();
  });

  it('with an unknown start counts as begun', () => {
    const id = create(1, 'A');
    write(3, id, 'Limit: 2 MB');
    write(5, id, 'Limit: 3 MB');
    db.knowledge.db.exec('UPDATE stash_versions SET started_at = NULL WHERE version = 2');
    expect(changes().one(id, at(2))).toMatchObject({ from: 2, to: 3 });
    expect(values(id, 2)).toEqual(['Limit: 2 MB → 3 MB']);
  });

  it('may be gone: then nothing is said about values', () => {
    const id = create(1, 'A');
    write(5, id, 'Limit: 2 MB');
    write(6, id, 'Limit: 3 MB');
    db.knowledge.db.exec('DELETE FROM stash_versions WHERE version = 1');
    expect(changes().one(id, at(3))).toMatchObject({ kind: 'changed', from: null, values: [] });
  });
});

describe('values', () => {
  it('at most three, with the number of the others', () => {
    const lines = (n: number) => 'abcde'.replace(/./g, (key) => `limit ${key}: ${n}\n`);
    const id = create(1, 'A', lines(1));
    write(5, id, lines(2).replace('c: 2', 'c: 3'));
    // The same pair of old and new counts once.
    expect(changes().one(id, at(3))).toMatchObject({ values: [{}, {}], more: 0 });
    write(
      6,
      id,
      'abcde'.replace(/./g, (key) => `limit ${key}: ${key.charCodeAt(0)}\n`),
    );
    expect(changes().one(id, at(3))).toMatchObject({ values: [{}, {}, {}], more: 2 });
  });

  it('compares the files changed since only, a new file is named', () => {
    const id = create(1, 'A');
    on(5);
    db.updateStash(id, {
      files: [
        { filename: 'a.md', content: 'Limit: 1 MB' },
        { filename: 'b.md', content: 'Limit: 2 MB' },
      ],
    });
    expect(changes().one(id, at(3))).toMatchObject({ values: [], file: 'b.md', line: 1 });
  });

  it('a file that was changed back has nothing to show', () => {
    const id = create(1, 'A');
    write(5, id, 'Limit: 2 MB');
    write(6, id, 'Limit: 1 MB');
    const change = changes().one(id, at(3));
    expect(change).toMatchObject({ kind: 'changed', from: 1, to: 3, values: [], more: 0 });
    expect(change).not.toHaveProperty('file');
    expect(change).not.toHaveProperty('removed');
  });

  it('an attachment is named without a line, a long file is read in part', () => {
    const id = create(1, 'A');
    const files = (attachment: string, content: string) => ({
      files: [
        {
          filename: 'x.bin',
          content: Buffer.from(attachment).toString('base64'),
          encoding: 'base64' as const,
        },
        { filename: 'b.txt', content },
      ],
    });
    // The value stands where the text is cut.
    const long = (value: string) => `${'x\n'.repeat(99_995)}limit: ${value}\n`;
    db.updateStash(id, files('one', long('12345')));
    on(5);
    db.updateStash(id, files('two', long('12367')));
    const change = changes().one(id, at(3));
    expect(change).toMatchObject({ values: [], more: 0, file: 'x.bin' });
    expect(change).not.toHaveProperty('line');
  });

  it('for sixty stashes of an answer, the others come without', () => {
    const ids = Array.from({ length: 62 }, (_, i) => create(1, `A${i}`));
    for (const id of ids) write(5, id, 'Limit: 2 MB');
    const all = [...changes().many(ids, at(3)).values()];
    expect(all.map((change) => change.id)).toEqual(ids);
    expect(all.filter((change) => change.values.length === 1)).toHaveLength(60);
    expect(all.at(-1)).toMatchObject({ kind: 'changed', from: 1, to: 2, values: [] });
  });

  it('are compared once per version', () => {
    const id = create(1, 'A');
    write(5, id, 'Limit: 2 MB');
    changes().one(id, at(3));
    const prepare = vi.spyOn(db.knowledge.db, 'prepare');
    const compared = () =>
      prepare.mock.calls.filter(([sql]) => sql.includes('JOIN stash_version_files')).length;
    expect(values(id, 4)).toEqual(['Limit: 1 MB → 2 MB']);
    expect(compared()).toBe(0);
    write(6, id, 'Limit: 3 MB');
    prepare.mockClear();
    expect(values(id, 4)).toEqual(['Limit: 1 MB → 3 MB']);
    expect(compared()).toBe(1);
  });
});

describe('seen', () => {
  it('in the future means now, and hides no write that comes after', () => {
    const [id, other] = [create(2, 'A'), create(2, 'B')];
    on(9);
    changes().setSeen(at(9));
    // The clock ran ahead and was put right.
    on(3);
    expect(changes().seen()).toBe(at(3));
    expect(db.knowledge.since()).toBe(at(3));
    write(4, id, 'Limit: 2 MB');
    on(5);
    const changed = () =>
      changes()
        .since(db.knowledge.since(), 10)
        .items.map((item) => item.id);
    expect(changed()).toEqual([id]);
    write(6, other, 'Limit: 3 MB');
    expect(changed()).toEqual([other, id]);
  });

  it('keeps one date and returns the one before', () => {
    on(6);
    expect(changes().seen()).toBeNull();
    expect(changes().setSeen(at(3))).toBeNull();
    expect(changes().seen()).toBe(at(3));
    expect(changes().setSeen('2026-05-05T02:00:00+02:00')).toBe(at(3));
    expect(db.knowledge.since()).toBe(at(5));
    expect(changes().setSeen(null)).toBe(at(5));
    expect(changes().seen()).toBeNull();
    expect(changes().setSeen(null)).toBeNull();
  });
});
