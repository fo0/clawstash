import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { ClawStashDB } from '../db';

/**
 * Web and stdio run on one file. A write has to wait while the other process
 * holds the write lock: SQLite refuses it at once when its transaction has read
 * something before.
 */
const HOLD_MS = 150;

const HOLDER = `
  const Database = require('better-sqlite3');
  const { workerData: { path, sql, ms, signal } } = require('node:worker_threads');
  const db = new Database(path);
  db.exec('BEGIN IMMEDIATE');
  db.exec(sql);
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
  Atomics.wait(signal, 0, 1, ms);
  db.exec('COMMIT');
  db.close();
`;

let dir: string;
let path: string;
let db: ClawStashDB;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'clawstash-lock-'));
  path = join(dir, 'store.db');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  db?.close();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/** Runs `work` while another connection holds the write lock and does `sql` in it. */
async function whileLocked<T>(work: () => T, sql = ''): Promise<T> {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  const holder = new Worker(HOLDER, { eval: true, workerData: { path, sql, ms: HOLD_MS, signal } });
  const gone = new Promise((resolve, reject) => {
    holder.once('exit', resolve);
    holder.once('error', reject);
  });
  await vi.waitUntil(() => Atomics.load(signal, 0) === 1, { timeout: 5000, interval: 2 });
  try {
    return work();
  } finally {
    await gone;
  }
}

describe('while another process writes', () => {
  let id: string;

  beforeEach(() => {
    db = new ClawStashDB(path);
    id = db.createStash({ name: 'Caddy', files: [{ filename: 'a.md', content: 'one' }] }).id;
    db.updateStash(id, { files: [{ filename: 'a.md', content: 'two' }] });
  });

  const writes: Record<string, () => unknown> = {
    'an update': () => db.updateStash(id, { name: 'Caddy 2' }),
    'a restore': () => db.restoreStashVersion(id, 1),
    'the archive flag': () => db.archiveStash(id, true),
    'the backup flag': () => db.setStashNotes(id, { backup_enabled: false }),
    'a state': () => db.setStashNotes(id, { state: 'Runs.' }),
    'a create': () => db.createStash({ name: 'Keycloak', files: [] }),
    'a delete': () => db.deleteStash(id),
    'the search index': () => db.rebuildFtsIndex(),
    'the graph': () => (db as unknown as { rebuildStashRelations(): void }).rebuildStashRelations(),
  };
  it.each(Object.entries(writes))('%s waits', async (_name, write) => {
    const start = Date.now();
    expect(await whileLocked(() => write() !== null)).toBe(true);
    expect(Date.now() - start).toBeGreaterThanOrEqual(HOLD_MS - 20);
  });

  it('an update keeps the version the other one wrote meanwhile', async () => {
    const theirs = `
      INSERT INTO stash_versions (id, stash_id, name, description, tags, metadata, version, created_by, created_at, change_summary)
        SELECT 'v2', id, name, description, tags, metadata, version, 'mcp', updated_at, '{}' FROM stashes WHERE id = '${id}';
      UPDATE stashes SET version = 3, description = 'theirs' WHERE id = '${id}';`;
    const stash = await whileLocked(() => db.updateStash(id, { description: 'mine' }), theirs);
    expect(stash).toMatchObject({ version: 4, description: 'mine' });
    expect(db.getStashVersion(id, 3)).toMatchObject({ description: 'theirs' });
  });

  it('a session that has ended is refused, a valid one does not wait', async () => {
    const ended = db.createAdminSession(1, 'secret').token;
    const valid = db.createAdminSession(1, 'secret').token;
    db.knowledge.db
      .prepare("UPDATE admin_sessions SET expires_at = '2026-01-01' WHERE rowid = 1")
      .run();
    expect(await whileLocked(() => db.validateAdminSession(ended, 'secret'))).toEqual({
      valid: false,
    });
    let took = Infinity;
    await whileLocked(() => {
      const start = Date.now();
      expect(db.validateAdminSession(valid, 'secret').valid).toBe(true);
      took = Date.now() - start;
    });
    expect(took).toBeLessThan(HOLD_MS / 2);
  });
});

it('a new store opens while another process still sets it up', async () => {
  await whileLocked(() => {
    db = new ClawStashDB(path);
  }, 'CREATE TABLE other (id INTEGER)');
  expect(db.knowledge.db.pragma('journal_mode', { simple: true })).toBe('wal');
  expect(db.listStashes().total).toBe(0);
});
