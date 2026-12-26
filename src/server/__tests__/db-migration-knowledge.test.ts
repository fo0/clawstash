import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClawStashDB } from '../db';
import { MIGRATIONS, applyPendingMigrations } from '../db-migrations';
import { fileInfoColumnsSql, fileSizeSql } from '../file-encoding';
import { endedSql } from '../knowledge/ended';
import { columnsOf, dump } from './fixtures/dump';
import graph14 from './fixtures/graph-14.json';
import { LOGIN, LONG, NOTES, OLD, PROXY, createStore14 } from './fixtures/store-14';

/**
 * Migrations 15 to 18 (#860) on a store as an existing install has it. They
 * cannot be taken back, so everything that was there is compared value for
 * value.
 */
let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'clawstash-migration-'));
  path = join(dir, 'store.db');
  createStore14(path);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function read<T>(work: (db: Database.Database) => T): T {
  const db = new Database(path, { readonly: true });
  try {
    return work(db);
  } finally {
    db.close();
  }
}

function change(work: (db: Database.Database) => void): void {
  const db = new Database(path);
  db.pragma('foreign_keys = ON');
  work(db);
  db.close();
}

/** Opens and closes the store with the current code, which migrates it. */
const migrate = () => new ClawStashDB(path).close();
const appliedVersions = (db: Database.Database) =>
  db.prepare('SELECT version FROM schema_migrations ORDER BY version').pluck().all();

/** The new tables and columns; everything else has to stay. */
const NEW_TABLES = [
  'map_places',
  'stash_fact_keys',
  'stash_facts',
  'stash_index',
  'stash_links',
  'stash_terms',
  'stash_ties',
];
const NEW_COLUMNS: Record<string, string[]> = {
  stash_versions: ['started_at', 'state_written'],
  access_log: ['client'],
  stashes: ['state_written', 'files_removed_at'],
};
const NEW_INDEXES = [
  'idx_stash_fact_keys_fact',
  'idx_stash_facts_stash',
  'idx_stash_files_changed',
  'idx_stash_files_info',
  'idx_stash_links_replaces',
  'idx_stash_links_target',
  'idx_stash_terms_n',
  'idx_stash_ties_other',
];

const startsOf = (id: string) =>
  read((db) =>
    db
      .prepare('SELECT version, started_at FROM stash_versions WHERE stash_id = ? ORDER BY 1')
      .raw()
      .all(id),
  );

describe('migrations 15 to 18', () => {
  it('leave every column of every old table as it was', () => {
    const { columns, rows } = read((db) => {
      const old = columnsOf(db);
      return { columns: old, rows: dump(db, old) };
    });
    // The fixture has rows where a migration could do harm.
    for (const table of Object.keys(columns)) {
      expect(rows[table].length, table).toBeGreaterThan(0);
    }

    migrate();

    const { schema_migrations: before, ...kept } = rows;
    const { schema_migrations: after, ...now } = read((db) => dump(db, columns));
    expect(now).toEqual(kept);
    expect(after.filter((row) => before.includes(row))).toEqual(before);
    expect(after).toHaveLength(MIGRATIONS.length);
  });

  it('add only the planned tables, columns and indexes, the new tables empty', () => {
    const indexes = (db: Database.Database) =>
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
        .pluck()
        .all();
    const before = read(columnsOf);
    const indexed = read(indexes);
    migrate();
    const after = read(columnsOf);
    expect(read(indexes).sort()).toEqual([...indexed, ...NEW_INDEXES].sort());
    const added = Object.keys(after).filter((table) => !(table in before));
    expect(added).toEqual(NEW_TABLES);
    for (const [table, columns] of Object.entries(before)) {
      expect(after[table], table).toEqual([...columns, ...(NEW_COLUMNS[table] ?? [])]);
    }
    const rows = read(dump);
    for (const table of NEW_TABLES) expect(rows[table], table).toEqual([]);
    expect(read((db) => db.prepare('SELECT COUNT(client) FROM access_log').pluck().get())).toBe(0);
  });

  it('work out when each stored version began', () => {
    migrate();
    expect(startsOf(PROXY)).toEqual([
      [1, '2026-01-01T08:00:00.000Z'], // its own creation
      [2, '2026-01-03T08:00:00.002Z'], // first update in the log
      [3, '2026-01-05T08:00:00.000Z'], // end of version 2
    ]);
    expect(startsOf(LOGIN)[1]).toEqual([2, '2026-02-02T08:00:00.000Z']); // a restore writes too
    expect(startsOf(NOTES)[1]).toEqual([2, null]); // the log line of its start is gone
    expect(startsOf(LONG)).toEqual([
      [7, null], // the version before it was pruned
      [8, '2026-03-01T08:00:00.000Z'],
    ]);
    expect(startsOf(OLD)).toEqual([[1, '2026-01-03T08:00:00.000Z']]);
    expect(
      read((db) =>
        db
          .prepare('SELECT COUNT(*) FROM stash_versions WHERE started_at > created_at')
          .pluck()
          .get(),
      ),
    ).toBe(0);
  });

  it('do not take the end of a version for its start', () => {
    change((db) => {
      // Written by the first update, as servers did before version 1 had a row.
      db.prepare(
        "UPDATE stash_versions SET created_at = ?, created_by = 'mcp' WHERE stash_id = ? AND version = 1",
      ).run('2026-02-03T08:00:00.000Z', NOTES);
      // The line of the write that ended version 2, in the same millisecond.
      db.prepare(
        `UPDATE access_log SET timestamp = (
           SELECT created_at FROM stash_versions WHERE stash_id = @id AND version = 2)
         WHERE stash_id = @id AND action = 'update'`,
      ).run({ id: NOTES });
      // A gap: version 7 is missing, so nothing says when version 8 began.
      db.prepare('UPDATE stash_versions SET version = 6 WHERE stash_id = ? AND version = 7').run(
        LONG,
      );
    });
    migrate();
    expect(startsOf(NOTES)).toEqual([
      [1, '2026-02-01T08:00:00.005Z'],
      [2, null],
    ]);
    expect(startsOf(LONG)).toEqual([
      [6, null],
      [8, null],
    ]);
  });

  it('keep the graph answers', () => {
    const db = new ClawStashDB(path);
    // Written by the version before (ca451e2) on the same store.
    expect(db.getStashGraph({})).toEqual(graph14.relations);
    expect(
      db.getStashGraph({ mode: 'versions', include_versions: true, include_archived: true }),
    ).toEqual(graph14.versions);
    expect(db.getTagGraph({})).toEqual(graph14.tags);
    db.close();
  });

  it('refuse rows that make no sense, and drop those of a deleted stash', () => {
    const db = new ClawStashDB(path);
    const raw = db.knowledge.db;
    const link = (from: string, to: string, kind: string) => () =>
      raw.prepare('INSERT INTO stash_links VALUES (?, ?, ?, ?, ?)').run(from, to, kind, '', '');
    const place = (id: string, cell: number) => () =>
      raw.prepare("INSERT INTO map_places VALUES (?, ?, '')").run(id, cell);
    expect(link(PROXY, LOGIN, 'likes')).toThrow(/CHECK/);
    expect(link(PROXY, PROXY, 'see')).toThrow(/CHECK/);
    expect(link(PROXY, 'gone', 'see')).toThrow(/FOREIGN KEY/);
    expect(place(PROXY, 20)).toThrow(/CHECK/);
    for (const row of [link(PROXY, LOGIN, 'see'), link(LOGIN, NOTES, 'see')]) row();
    for (const row of [place(PROXY, 0), place(LOGIN, 19)]) row();
    expect(link(PROXY, LOGIN, 'part_of')).toThrow(/UNIQUE/);
    expect(place(NOTES, 0)).toThrow(/UNIQUE/);

    db.deleteStash(LOGIN);
    expect(raw.prepare('SELECT * FROM stash_links').all()).toEqual([]);
    expect(raw.prepare('SELECT stash_id FROM map_places').pluck().all()).toEqual([PROXY]);
    db.close();
  });

  it('drop everything derived from a deleted stash', () => {
    migrate();
    change((db) => {
      db.exec(`
        INSERT INTO stash_index VALUES (1, '${LOGIN}', 3, 1, '', '', '', 0), (2, '${PROXY}', 4, 1, '', '', '', 0);
        INSERT INTO stash_terms VALUES (1, 'w', 'login', 1), (2, 'w', 'proxy', 1);
        INSERT INTO stash_ties VALUES ('${LOGIN}', '${NOTES}', 1, '', ''), ('${PROXY}', '${LOGIN}', 1, '', ''),
          ('${PROXY}', '${NOTES}', 1, '', '');
        INSERT INTO stash_facts VALUES (1, '${LOGIN}', 'a.md', 1, '', '[]', '[]', ''),
          (2, '${PROXY}', 'a.md', 1, '', '[]', '[]', '');
        INSERT INTO stash_fact_keys (key, fact_id, first) VALUES ('login', 1, 1), ('proxy', 2, 1);
      `);
      db.prepare('DELETE FROM stashes WHERE id = ?').run(LOGIN);
      const left = (sql: string) => db.prepare(sql).pluck().all();
      expect(left('SELECT stash_id FROM stash_index')).toEqual([PROXY]);
      expect(left('SELECT term FROM stash_terms')).toEqual(['proxy']);
      expect(left('SELECT stash_id || other_id FROM stash_ties')).toEqual([PROXY + NOTES]);
      expect(left('SELECT stash_id FROM stash_facts')).toEqual([PROXY]);
      expect(left('SELECT key FROM stash_fact_keys')).toEqual(['proxy']);
    });
  });

  it('leave a sound store that a second start does not touch', () => {
    migrate();
    const first = read((db) => {
      expect(db.pragma('foreign_key_check')).toEqual([]);
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
      expect(appliedVersions(db)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
      return { rows: dump(db), schema: schemaOf(db) };
    });
    migrate();
    expect(read((db) => ({ rows: dump(db), schema: schemaOf(db) }))).toEqual(first);
  });

  it('let a list read neither the content of a file nor all links of a stash', () => {
    migrate();
    read((db) => {
      const plan = (sql: string) =>
        (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[])
          .map(({ detail }) => detail)
          .join('\n');
      const info = 'USING COVERING INDEX idx_stash_files_info (stash_id=?)';
      const ofOne = `SELECT ${fileInfoColumnsSql()} FROM stash_files WHERE stash_id = '${NOTES}'`;
      expect(plan(`${ofOne} ORDER BY sort_order`)).toBe(`SEARCH stash_files ${info}`);
      const size = `SELECT SUM(${fileSizeSql('f')}) FROM stash_files f WHERE f.stash_id = s.id`;
      expect(plan(`SELECT (${size}) FROM stashes s`)).toContain(`SEARCH f ${info}`);
      expect(plan(`SELECT s.id FROM stashes s WHERE ${endedSql('s')}`)).toContain(
        'SEARCH ended_l USING COVERING INDEX idx_stash_links_replaces (target_id=?)',
      );
    });
  });

  it('end in the same schema as a new store', () => {
    migrate();
    const fresh = new ClawStashDB(':memory:');
    expect(read(schemaOf)).toEqual(schemaOf(fresh.knowledge.db));
    fresh.close();
  });

  it('roll back together when one of them fails', () => {
    const before = read((db) => ({ rows: dump(db), schema: schemaOf(db) }));
    const blocker = new Database(path);
    blocker.exec('CREATE TABLE stash_facts (id INTEGER)');
    blocker.close();
    expect(() => new ClawStashDB(path)).toThrow(/stash_facts/);
    const unblock = new Database(path);
    unblock.exec('DROP TABLE stash_facts');
    unblock.close();
    expect(read((db) => ({ rows: dump(db), schema: schemaOf(db) }))).toEqual(before);
    migrate();
    expect(read(appliedVersions)).toEqual(MIGRATIONS.map((m) => m.version));
  });
});

// Web and stdio run on one file and may start at the same moment.
describe('two processes that open an old store at once', () => {
  let web: Database.Database;
  let stdio: Database.Database;

  beforeEach(() => {
    web = new Database(path);
    stdio = new Database(path, { timeout: 0 });
  });
  afterEach(() => {
    web.close();
    stdio.close();
  });

  it('the later one finds the work done', () => {
    // The other process migrates after this one has seen that there is work.
    const transaction = web.transaction.bind(web);
    vi.spyOn(web, 'transaction').mockImplementationOnce(((work: () => unknown) => {
      expect(applyPendingMigrations(stdio)).toBe(4);
      return transaction(work);
    }) as typeof web.transaction);
    expect(applyPendingMigrations(web)).toBe(0);
    expect(read(appliedVersions)).toEqual(MIGRATIONS.map((m) => m.version));
  });

  it('nobody else writes from the first look on', () => {
    // The first log line comes before the first migration has written anything.
    const log = vi.spyOn(console, 'error').mockImplementationOnce(() => {
      expect(() => stdio.exec('BEGIN IMMEDIATE')).toThrow(/locked/);
    });
    expect(applyPendingMigrations(web)).toBe(4);
    expect(log.mock.results[0].type).toBe('return');
  });

  it('a start without work takes no lock', () => {
    migrate();
    stdio.exec('BEGIN IMMEDIATE');
    web.pragma('busy_timeout = 0');
    expect(applyPendingMigrations(web)).toBe(0);
    stdio.exec('ROLLBACK');
  });
});

/** Statements that made the schema, without regard to white space. */
function schemaOf(db: Database.Database): string[] {
  const statements = db
    .prepare('SELECT sql FROM sqlite_master WHERE sql IS NOT NULL')
    .pluck()
    .all() as string[];
  return statements.map((sql) => sql.replace(/IF NOT EXISTS /, '').replace(/\s+/g, ' ')).sort();
}
