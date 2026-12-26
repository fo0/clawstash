import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClawStashDB } from '../../db';
import { runBuilderToEnd } from '../builder';

let dir: string;
let db: ClawStashDB;
let ids: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'readiness-'));
  db = new ClawStashDB(join(dir, 'store.db'));
  ids = Array.from({ length: 12 }, (_, i) => create(db, `Note ${i}`));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true });
  vi.restoreAllMocks();
});

const create = (store: ClawStashDB, name: string) =>
  store.createStash({ name, files: [{ filename: 'a.md', content: `See ${name}.` }] }).id;
const isReady = (id: string) => db.knowledge.context(id).ready;
const untie = (id: string) =>
  db.knowledge.db.prepare('UPDATE stash_index SET tied_n = 0 WHERE stash_id = ?').run(id);

describe('a stash is ready', () => {
  it('when the overview is: not before the first build, nor after an import until the next', () => {
    for (let round = 0; round < 2; round++) {
      expect(db.knowledge.overview().ready).toBe(false);
      expect(ids.map(isReady)).not.toContain(true);
      runBuilderToEnd(db);
      expect(db.knowledge.overview().ready).toBe(true);
      expect(ids.map(isReady)).not.toContain(false);
      db.knowledge.reset();
    }
  });

  it('not as long as its own ties are missing, whatever the store is', () => {
    runBuilderToEnd(db);
    untie(ids[3]);
    expect(db.knowledge.overview().ready).toBe(true);
    expect(ids.filter((id) => !isReady(id))).toEqual([ids[3]]);
    db.knowledge.db.prepare('DELETE FROM stash_index WHERE stash_id = ?').run(ids[4]);
    expect(isReady(ids[4])).toBe(false);
  });

  it('not when it was written while the others are still to be built', () => {
    runBuilderToEnd(db);
    db.knowledge.reset();
    db.updateStash(ids[0], { description: 'New.' });
    expect(isReady(ids[0])).toBe(false);
  });
});

describe('the store', () => {
  it('is gone through once, and again after a write of another process', () => {
    runBuilderToEnd(db);
    const ofStore = vi.spyOn(db.knowledge.readiness, 'ofStore');
    ids.forEach(isReady);
    ids.push(create(db, 'Another'));
    expect(ids.map(isReady)).not.toContain(false);
    expect(ofStore).toHaveBeenCalledTimes(1);

    const other = new ClawStashDB(join(dir, 'store.db'));
    other.knowledge.reset();
    other.updateStash(ids[0], { description: 'New.' });
    expect(isReady(ids[0])).toBe(false);
    expect(ofStore).toHaveBeenCalledTimes(2);
    runBuilderToEnd(other);
    other.close();
    expect(ids.map(isReady)).not.toContain(false);
    expect(ofStore).toHaveBeenCalledTimes(3);
  });

  it('is not gone through for a stash that has no ties yet', () => {
    db.knowledge.reset();
    const ofStore = vi.spyOn(db.knowledge.readiness, 'ofStore');
    expect(isReady(ids[0])).toBe(false);
    expect(ofStore).not.toHaveBeenCalled();
  });
});
