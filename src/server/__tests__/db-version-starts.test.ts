import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ClawStashDB } from '../db';

/**
 * When a version began and who wrote it (migration 15). A stored row says when
 * its version *ended* and who wrote the one after it, so both are easy to get
 * off by one.
 */
let db: ClawStashDB;

const at = (hour: number) => `2026-05-01T${String(hour).padStart(2, '0')}:00:00.000Z`;
const file = (content: string) => [{ filename: 'a.md', content }];
const stored = (id: string) =>
  db.knowledge.db
    .prepare('SELECT version, started_at FROM stash_versions WHERE stash_id = ? ORDER BY version')
    .raw()
    .all(id);
const listed = (id: string) =>
  db.getStashVersions(id).map((v) => [v.version, v.started_at, v.written_by]);

/** A write as a route or tool does it: the change, then its line in the log. */
function write(id: string, hour: number, source: 'api' | 'mcp' | 'ui') {
  vi.setSystemTime(new Date(at(hour)));
  db.updateStash(id, { files: file(`hour ${hour}`) }, source);
  db.logAccess(id, source, 'update');
}

function create(): string {
  vi.setSystemTime(new Date(at(1)));
  const { id } = db.createStash({ files: file('new') });
  db.logAccess(id, 'mcp', 'create');
  return id;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(at(0)), toFake: ['Date'] });
  db = new ClawStashDB(':memory:');
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});

describe('version starts', () => {
  it('are stored from the first version on', () => {
    const id = create();
    write(id, 2, 'ui');
    write(id, 3, 'api');
    write(id, 4, 'mcp');
    expect(stored(id)).toEqual([
      [1, at(1)],
      [2, at(2)],
      [3, at(3)],
    ]);
    expect(listed(id)).toEqual([
      [4, at(4), 'mcp'],
      [3, at(3), 'api'],
      [2, at(2), 'ui'],
      [1, at(1), 'mcp'],
    ]);
  });

  it('hold for a restore, which is a write as well', () => {
    const id = create();
    write(id, 2, 'ui');
    vi.setSystemTime(new Date(at(3)));
    db.restoreStashVersion(id, 1, 'api');
    db.logAccess(id, 'api', 'restore_version:1');
    expect(stored(id)).toEqual([
      [1, at(1)],
      [2, at(2)],
    ]);
    expect(listed(id)[0]).toEqual([3, at(3), 'api']);
  });

  it('do not move with a state, a link or a flag', () => {
    const id = create();
    write(id, 2, 'ui');
    vi.setSystemTime(new Date(at(3)));
    db.updateStash(id, { state: 'Runs.' });
    db.archiveStash(id, true);
    write(id, 4, 'api');
    expect(stored(id)).toEqual([
      [1, at(1)],
      [2, at(2)],
    ]);
  });

  it('name nobody where nothing tells', () => {
    const id = create();
    write(id, 2, 'ui');
    write(id, 3, 'api');
    write(id, 4, 'mcp');
    db.knowledge.db.exec('DELETE FROM access_log; UPDATE stash_versions SET started_at = NULL');
    // As after writes of an older server: the rows still tell most of it.
    expect(listed(id)).toEqual([
      [4, at(4), 'mcp'],
      [3, at(3), 'api'],
      [2, null, null],
      [1, at(1), null],
    ]);
    // A row is gone: the one before it does not say when the next one began.
    write(id, 5, 'ui');
    db.knowledge.db.exec('DELETE FROM stash_versions WHERE version = 3');
    db.knowledge.db.exec('UPDATE stash_versions SET started_at = NULL');
    expect(listed(id)[1]).toEqual([4, null, null]);
  });

  it('name the writer of a live second version', () => {
    const id = create();
    write(id, 2, 'ui');
    expect(listed(id)).toEqual([
      [2, at(2), 'ui'],
      [1, at(1), 'mcp'],
    ]);
  });

  it('take no other line of the log for the one that is gone', () => {
    const id = create();
    // Of a write that made no version, as an older server logs it.
    vi.setSystemTime(new Date(at(1).replace('01:00', '01:30')));
    db.logAccess(id, 'api', 'update');
    write(id, 2, 'ui');
    expect(listed(id)[0]).toEqual([2, at(2), 'ui']);
    write(id, 3, 'api');
    expect(listed(id)[1]).toEqual([2, at(2), 'ui']);
    db.knowledge.db.prepare('DELETE FROM access_log WHERE timestamp = ?').run(at(1));
    db.knowledge.db.prepare('DELETE FROM access_log WHERE timestamp = ?').run(at(2));
    // Left are the line before it and the one of the write that ended it.
    expect(listed(id)).toEqual([
      [3, at(3), 'api'],
      [2, at(2), null],
      [1, at(1), null],
    ]);
  });

  it('hold where the first update wrote the row of version 1', () => {
    const row = { name: '', description: '', tags: '[]', metadata: '{}', version: 1 };
    const id = '11111111-1111-4111-8111-111111111111';
    // A ZIP without version rows.
    db.importAllData({
      stashes: [{ ...row, id, created_at: at(1), updated_at: at(1) }],
      stash_files: [],
    });
    write(id, 2, 'ui');
    write(id, 3, 'api');
    const starts = [
      [3, at(3), 'api'],
      [2, at(2), 'ui'],
      [1, at(1), null],
    ];
    expect(listed(id)).toEqual(starts);
    // As an older server leaves the rows: that of version 1 says when it ended.
    db.knowledge.db.exec('UPDATE stash_versions SET started_at = NULL');
    expect(listed(id)).toEqual([starts[0], [2, null, null], starts[2]]);
  });

  it('are the same on every page of the list', () => {
    const id = create();
    for (let hour = 2; hour <= 6; hour++) write(id, hour, hour % 2 ? 'api' : 'mcp');
    const all = db.getStashVersions(id);
    const pages = [0, 2, 4].flatMap((offset) => db.getStashVersions(id, { limit: 2, offset }));
    expect(pages).toEqual(all);
  });
});

describe('access log', () => {
  it('keeps the label of the calling token', () => {
    const { id } = db.createStash({ files: file('new') });
    db.logAccess(id, 'mcp', 'read', '192.0.2.1', 'agent/1.0', 'Laptop');
    vi.setSystemTime(new Date(at(2)));
    db.logAccess(id, 'ui', 'read');
    expect(db.getAccessLog(id)).toMatchObject([
      { source: 'ui', client: null },
      { source: 'mcp', user_agent: 'agent/1.0', client: 'Laptop' },
    ]);
  });
});
