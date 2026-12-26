import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ClawStashDB, type Stash } from '../../db';
import { MAX_STATE_LENGTH } from '../../validation';
import type { ChangedStash, Tie } from '../../../knowledge-types';

/** The facade: when it is told of a write, and what it puts together. */
let db: ClawStashDB;

const files = [{ filename: 'README.md', content: 'Hello' }];
const create = (name: string, input: object = {}) => db.createStash({ name, files, ...input }).id;

const tie = (id: string): Tie => ({
  id,
  name: id,
  sign: id,
  why: 'named here',
  weight: 0.5,
  by: 'text',
  ended: false,
  state: '',
  updated: '',
  changed: false,
});
const change = (id: string): ChangedStash => ({
  id,
  name: id,
  sign: id,
  kind: 'changed',
  at: '',
  from: 1,
  to: 2,
  values: [],
  more: 0,
  state: '',
  main: null,
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-10T08:00:00.000Z'), toFake: ['Date'] });
  db = new ClawStashDB(':memory:');
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('after a write', () => {
  it('the index gets the stash as stored, once and after the commit', () => {
    const wrote = db.knowledge.wrote.bind(db.knowledge);
    const inTransaction: boolean[] = [];
    vi.spyOn(db.knowledge, 'wrote').mockImplementation((id, stash) => {
      inTransaction.push(db.knowledge.db.inTransaction);
      wrote(id, stash);
    });
    const written: Stash[] = [];
    vi.spyOn(db.knowledge.index, 'write').mockImplementation((stash) => void written.push(stash));
    const compute = vi.spyOn(db.knowledge.ties, 'compute');

    const id = create('Caddy', { state: 'Runs.' });
    expect(written.at(-1)).toEqual(db.getStash(id));
    db.updateStash(id, { name: 'Caddy 2' });
    expect(written.at(-1)).toEqual(db.getStash(id));
    db.restoreStashVersion(id, 1);
    expect(written.at(-1)).toEqual(db.getStash(id));
    expect(written.map((stash) => stash.version)).toEqual([1, 2, 3]);
    expect(compute).toHaveBeenCalledTimes(3);

    db.deleteStash(id);
    expect(written).toHaveLength(3);
    expect(inTransaction).toEqual([false, false, false, false]);
  });

  it('the builder is told, also when only ended or not may have changed', () => {
    const kick = vi.fn();
    db.knowledge.setBuilder(kick);
    const calls = (work: () => unknown) => {
      kick.mockClear();
      work();
      return kick.mock.calls.length;
    };
    const a = create('A');
    const b = create('B');
    expect(calls(() => db.updateStash(a, { name: 'AA' }))).toBe(1);
    expect(calls(() => db.archiveStash(a, true))).toBe(1);
    expect(calls(() => db.setStashFlags(a, { archived: false }))).toBe(1);
    expect(calls(() => db.setStashNotes(a, { links: [{ to: b, as: 'replaces' }] }))).toBe(1);
    expect(calls(() => db.setStashNotes(a, { links: [{ to: b, as: 'replaces' }] }))).toBe(0);
    expect(calls(() => db.deleteStash(a))).toBe(1);
    expect(calls(() => db.importAllData({ stashes: [], stash_files: [] }))).toBe(1);
    db.knowledge.setBuilder(null);
    expect(calls(() => create('C'))).toBe(0);
  });

  it('a failure of index or builder is logged and never reaches the write', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { index, facts, ties } = db.knowledge;
    vi.spyOn(index, 'write').mockImplementation((stash) => {
      db.knowledge.db
        .prepare(
          "INSERT INTO stash_index (stash_id, version, rules, head, sentence, indexed_at) VALUES (?, 1, 1, '', '', '')",
        )
        .run(stash.id);
    });
    vi.spyOn(facts, 'write').mockImplementation(() => {
      throw new Error('no facts');
    });
    vi.spyOn(ties, 'shown').mockImplementation(() => {
      throw new Error('no ties');
    });
    db.knowledge.setBuilder(() => {
      throw new Error('no builder');
    });
    const id = create('Caddy');
    expect(db.getStash(id)!.name).toBe('Caddy');
    // Index, facts and ties of a stash belong together: none of them is kept.
    expect(db.knowledge.db.prepare('SELECT COUNT(*) FROM stash_index').pluck().get()).toBe(0);
    expect(db.knowledge.echo(id)).toEqual({ related: [], check: [] });
    expect(log.mock.calls.filter(([text]) => String(text).startsWith('[knowledge]'))).toHaveLength(
      3,
    );
  });

  it('the answer carries at most five ties and what to check', () => {
    const check = [{ id: 'x', name: 'x', says: '2.11.7', file: 'a.md', line: 3 }];
    const shown = vi.spyOn(db.knowledge.ties, 'shown').mockReturnValue([tie('x')]);
    vi.spyOn(db.knowledge.facts, 'check').mockReturnValue(check);
    expect(db.knowledge.echo('id')).toEqual({ related: [tie('x')], check });
    expect(shown).toHaveBeenCalledWith('id', 5);
  });
});

describe('describe', () => {
  it('gives state, dates, reads and ended for a page of stashes', () => {
    const log = create('Report — disks', { metadata: { state: ' Full. ' } });
    const page = create('Report — memory');
    const bare = create('Bare [archived]');
    db.updateStash(bare, { files: [] });
    for (const action of ['create', 'read', 'read', 'read_file:a.md', 'read_versions', 'update']) {
      db.logAccess(log, 'mcp', action);
    }
    // The web GUI reads what it previews.
    db.logAccess(page, 'ui', 'read');
    vi.setSystemTime(new Date('2026-05-11T08:00:00.000Z'));
    db.updateStash(page, { files: [{ filename: 'README.md', content: '# Memory\n\nAll of it.' }] });
    db.updateStash(log, { name: 'Report — disks 2', state: 'Full again.' });

    const extras = db.knowledge.describe([log, page, bare, 'unknown']);
    expect(Object.fromEntries(extras)).toEqual({
      [log]: {
        sign: 'disks 2',
        state: 'Full again.',
        state_by: 'agent',
        // A name or a state changes no file.
        changed_at: '2026-05-10T08:00:00.000Z',
        reads: 3,
        ended: false,
        belongs: null,
      },
      [page]: {
        sign: 'memory',
        state: 'All of it.',
        state_by: 'page',
        changed_at: '2026-05-11T08:00:00.000Z',
        reads: 0,
        ended: false,
        belongs: null,
      },
      [bare]: {
        sign: 'Bare',
        state: '',
        state_by: '',
        changed_at: '2026-05-10T08:00:00.000Z',
        reads: 0,
        ended: true,
        belongs: null,
      },
    });
    expect(db.knowledge.describe([])).toEqual(new Map());
  });

  it('shows no more of a state than one may have', () => {
    // `metadata` takes a text of any length.
    const id = create('Log', { metadata: { state: 'x'.repeat(100_000) } });
    expect(db.knowledge.describe([id]).get(id)!.state).toBe('x'.repeat(MAX_STATE_LENGTH));
  });

  it('adds the change only when asked with a date, and only where there is one', () => {
    const [a, b] = [create('A'), create('B')];
    const many = vi.spyOn(db.knowledge.changes, 'many');
    many.mockReturnValue(new Map([[a, change(a)]]));
    expect(db.knowledge.describe([a, b]).get(a)).not.toHaveProperty('change');
    expect(many).not.toHaveBeenCalled();
    const extras = db.knowledge.describe([a, b], '2026-05-01T00:00:00.000Z');
    expect(extras.get(a)!.change).toEqual(change(a));
    expect(extras.get(b)).not.toHaveProperty('change');
    expect(many).toHaveBeenCalledWith([a, b], '2026-05-01T00:00:00.000Z');
  });
});

describe('context', () => {
  it('shows at most 18 ties and counts all', () => {
    const id = create('Hub');
    const ties = Array.from({ length: 25 }, (_, i) => tie(String(i)));
    vi.spyOn(db.knowledge.ties, 'shownFor').mockReturnValue(new Map([[id, ties]]));
    const belongs = { id: 'x', sign: 'x', why: 'part of' };
    vi.spyOn(db.knowledge.map, 'belongs').mockReturnValue(new Map([[id, belongs]]));
    // Longer ago than "since" reaches back.
    vi.setSystemTime(new Date('2026-05-20T08:00:00.000Z'));
    expect(db.knowledge.context(id)).toEqual({
      ready: false,
      related: ties.slice(0, 18),
      total: 25,
      belongs,
      changed: null,
    });
  });
});

describe('since', () => {
  it('is the given date, else "seen until", else the last seven days', () => {
    const since = () => db.knowledge.overview().since;
    expect(db.knowledge.overview('2026-01-01T00:00:00.000Z').since).toBe(
      '2026-01-01T00:00:00.000Z',
    );
    expect(since()).toBe('2026-05-03T08:00:00.000Z');
    db.setAppSetting('seen_until', '2026-05-09T00:00:00.000Z');
    expect(since()).toBe('2026-05-09T00:00:00.000Z');
    const one = vi.spyOn(db.knowledge.changes, 'one');
    db.knowledge.context(create('A'));
    expect(one).toHaveBeenCalledWith(expect.any(String), '2026-05-09T00:00:00.000Z');
  });
});

describe('export and import', () => {
  const rows = () => {
    const { stash_links, map_places, stash_versions } = db.exportAllData();
    return { stash_links, map_places, stash_versions };
  };

  it('carry links, places and version starts, and start the index anew', () => {
    const [a, b] = [create('A'), create('B')];
    db.setStashNotes(a, { links: [{ to: b, as: 'replaces' }] }, 'mcp');
    db.knowledge.db.prepare("INSERT INTO map_places VALUES (?, 7, '2026-05-01')").run(b);
    const data = db.exportAllData();
    expect(data.stash_links).toEqual([
      {
        stash_id: a,
        target_id: b,
        kind: 'replaces',
        created_by: 'mcp',
        created_at: '2026-05-10T08:00:00.000Z',
      },
    ]);
    expect(data.map_places).toEqual([{ stash_id: b, cell: 7, placed_at: '2026-05-01' }]);
    expect(data.stash_versions[0].started_at).toBe('2026-05-10T08:00:00.000Z');
    const before = rows();

    const clear = vi.spyOn(db.knowledge.index, 'clear');
    db.importAllData(data);
    expect(rows()).toEqual(before);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(db.knowledge.db.inTransaction).toBe(false);
  });

  it('take an export from before both files existed', () => {
    const [a, b] = [create('A'), create('B')];
    db.setStashNotes(a, { links: [{ to: b, as: 'see' }] });
    db.knowledge.db.prepare("INSERT INTO map_places VALUES (?, 7, '')").run(b);
    const { stashes, stash_files, stash_versions, stash_version_files } = db.exportAllData();
    const old = stash_versions.map(({ started_at: _new, ...row }) => row);
    db.importAllData({ stashes, stash_files, stash_versions: old, stash_version_files });
    expect(rows()).toMatchObject({ stash_links: [], map_places: [] });
    expect(db.exportAllData().stash_versions[0].started_at).toBeNull();
    expect(db.getStash(a)!.name).toBe('A');
  });

  it('leave "seen until" as it is', () => {
    db.setAppSetting('seen_until', '2026-05-09T00:00:00.000Z');
    const id = create('A');
    db.importAllData(db.exportAllData());
    expect(db.getStash(id)!.name).toBe('A');
    expect(db.getAppSetting('seen_until')).toBe('2026-05-09T00:00:00.000Z');
  });
});
