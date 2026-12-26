import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClawStashDB } from '../db';
import { MIGRATIONS } from '../db-migrations';
import { columnsOf, dump } from './fixtures/dump';
import graph14 from './fixtures/graph-14.json';
import { LOGIN, LONG, NOTES, OLD, PROXY, createStore14 } from './fixtures/store-14';

/**
 * Migrations 15 and 16 (#860) on a store as an existing install has it. They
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
  stash_versions: ['started_at'],
  access_log: ['client'],
};

describe('migrations 15 and 16', () => {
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

  it('add only the planned tables and columns, the new tables empty', () => {
    const before = read(columnsOf);
    migrate();
    const after = read(columnsOf);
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
    const started = (id: string) =>
      read((db) =>
        db
          .prepare('SELECT version, started_at FROM stash_versions WHERE stash_id = ? ORDER BY 1')
          .raw()
          .all(id),
      );
    expect(started(PROXY)).toEqual([
      [1, '2026-01-01T08:00:00.000Z'], // its own creation
      [2, '2026-01-03T08:00:00.002Z'], // first update in the log
      [3, '2026-01-05T08:00:00.000Z'], // end of version 2
    ]);
    expect(started(LOGIN)[1]).toEqual([2, '2026-02-02T08:00:00.000Z']); // a restore writes too
    expect(started(NOTES)[1]).toEqual([2, null]); // the log line of its start is gone
    expect(started(LONG)).toEqual([
      [7, null], // the version before it was pruned
      [8, '2026-03-01T08:00:00.000Z'],
    ]);
    expect(started(OLD)).toEqual([[1, '2026-01-03T08:00:00.000Z']]);
    expect(
      read((db) =>
        db
          .prepare('SELECT COUNT(*) FROM stash_versions WHERE started_at > created_at')
          .pluck()
          .get(),
      ),
    ).toBe(0);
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

  it('leave a sound store that a second start does not touch', () => {
    migrate();
    const first = read((db) => {
      expect(db.pragma('foreign_key_check')).toEqual([]);
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
      expect(appliedVersions(db)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
      return { rows: dump(db), schema: schemaOf(db) };
    });
    migrate();
    expect(read((db) => ({ rows: dump(db), schema: schemaOf(db) }))).toEqual(first);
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

/** Statements that made the schema, without regard to white space. */
function schemaOf(db: Database.Database): string[] {
  const statements = db
    .prepare('SELECT sql FROM sqlite_master WHERE sql IS NOT NULL')
    .pluck()
    .all() as string[];
  return statements.map((sql) => sql.replace(/IF NOT EXISTS /, '').replace(/\s+/g, ' ')).sort();
}
