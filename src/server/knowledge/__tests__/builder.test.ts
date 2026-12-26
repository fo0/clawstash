import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ClawStashDB } from '../../db';
import { runBuilderToEnd, startBuilder, type Builder } from '../builder';

const HOUR = 60 * 60 * 1000;

let dir: string;
let opened: ClawStashDB[];
let errors: MockInstance<typeof console.error>;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-10T08:00:00.000Z') });
  dir = mkdtempSync(join(tmpdir(), 'builder-'));
  opened = [];
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  for (const db of opened) if (db.knowledge.db.open) db.close();
  rmSync(dir, { recursive: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function open(file = 'store.db'): ClawStashDB {
  const db = new ClawStashDB(join(dir, file));
  opened.push(db);
  return db;
}

/** Errors other than the lines about migrations. */
const logged = () =>
  errors.mock.calls.map(([line]) => String(line)).filter((line) => !line.startsWith('[DB]'));

const WORDS = ['harbour', 'lighthouse', 'ferry', 'island', 'tide', 'boat'];
/** As a server without an index has left it, but for the names: the first slice is a stash. */
function fill(db: ClawStashDB, count = 8): string[] {
  const ids = Array.from({ length: count }, (_, i) => {
    const [a, b, c] = [WORDS[i % 6], WORDS[(i + 1) % 6], WORDS[(i * i) % 6]];
    const content = `# ${a}\n\nThe ${b} at 192.0.2.${i % 3}, see ${c} log.\n\n| ${a} | 1.${i}.0 |\n|---|---|\n| ${b} | 2 |`;
    const name = i % 4 === 3 ? `${a} 2026-05-0${i}` : `${a} log`;
    return db.createStash({ name, tags: [a, c], files: [{ filename: 'README.md', content }] }).id;
  });
  db.knowledge.index.clear();
  db.knowledge.index.readNames();
  return ids;
}

const derived = (db: ClawStashDB) => {
  const all = (sql: string) => db.knowledge.db.prepare(sql).all();
  return {
    index: all(
      'SELECT stash_id, version, rules, head, sentence, tied_n FROM stash_index ORDER BY 1',
    ),
    terms: all(
      `SELECT i.stash_id, t.kind, t.term, t.weight FROM stash_terms t JOIN stash_index i ON i.n = t.n
       ORDER BY 1, 2, 3`,
    ),
    ties: all('SELECT * FROM stash_ties ORDER BY 1, 2'),
    facts: all('SELECT stash_id, filename, line, head, cells FROM stash_facts ORDER BY 1, 2, 3'),
    places: all('SELECT stash_id, cell FROM map_places ORDER BY 2'),
  };
};
const count = (db: ClawStashDB, where = '1') =>
  db.knowledge.db.prepare(`SELECT COUNT(*) FROM stash_index WHERE ${where}`).pluck().get();

/** Runs the timers until everything that was due is done, not the next look an hour later. */
function finish(minutes = 10): void {
  vi.advanceTimersByTime(minutes * 60 * 1000);
}

describe('the first build', () => {
  it('waits a moment, then does one stash at a time: every index, then the ties', () => {
    const db = open();
    fill(db);
    startBuilder(db);
    vi.advanceTimersByTime(499);
    expect(count(db)).toBe(0);
    for (let i = 1; i <= 8; i++) {
      vi.advanceTimersToNextTimer();
      expect([count(db), count(db, 'tied_n > 0')]).toEqual([i, 0]);
    }
    for (let i = 1; i <= 8; i++) {
      vi.advanceTimersToNextTimer();
      expect(count(db, 'tied_n > 0')).toBe(i);
    }
    finish();
    expect(derived(db).places.length).toBeGreaterThan(0);
    expect(logged()).toEqual([]);
  });

  it('reads the names of all stashes in a slice of its own', () => {
    fill(open());
    const db = open();
    const { index } = db.knowledge;
    const write = vi.spyOn(index, 'write');
    startBuilder(db);
    vi.advanceTimersByTime(500);
    expect(write).not.toHaveBeenCalled();
    expect(index.readNames()).toBe(false);
    vi.advanceTimersToNextTimer();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('rests as long as a slice took', () => {
    const db = open();
    fill(db);
    vi.spyOn(db.knowledge.facts, 'write').mockImplementation(() => {
      vi.spyOn(performance, 'now').mockReturnValueOnce(performance.now() + 40);
    });
    startBuilder(db);
    vi.advanceTimersByTime(500);
    expect(count(db)).toBe(1);
    vi.advanceTimersByTime(39);
    expect(count(db)).toBe(1);
    vi.advanceTimersByTime(1);
    expect(count(db)).toBe(2);
  });

  it('ends the same wherever it was killed', () => {
    const source = open();
    fill(source);
    source.close();
    const copy = (name: string) => copyFileSync(join(dir, 'store.db'), join(dir, name));

    copy('once.db');
    const once = open('once.db');
    startBuilder(once);
    finish();
    const whole = derived(once);
    expect(whole.ties.length).toBeGreaterThan(8);

    for (const slices of [1, 3, 8, 9, 12, 16, 17, 21]) {
      copy(`${slices}.db`);
      const killed = open(`${slices}.db`);
      startBuilder(killed);
      for (let i = 0; i < slices; i++) vi.advanceTimersToNextTimer();
      killed.close();
      const next = open(`${slices}.db`);
      startBuilder(next);
      finish();
      expect(derived(next)).toEqual(whole);
    }
  });

  it('ends the same with two processes on one file', () => {
    const one = open();
    fill(one);
    one.knowledge.db.pragma('wal_checkpoint(TRUNCATE)');
    copyFileSync(join(dir, 'store.db'), join(dir, 'once.db'));
    const once = open('once.db');
    startBuilder(once);
    const two = open();
    startBuilder(one);
    startBuilder(two);
    finish();
    expect(derived(one)).toEqual(derived(once));
    expect(logged()).toEqual([]);
  });

  it('passes over a stash that was deleted or written meanwhile', () => {
    const db = open();
    const ids = fill(db);
    startBuilder(db);
    vi.advanceTimersByTime(500);
    db.deleteStash(ids[3]);
    db.updateStash(ids[4], { name: 'New harbour' });
    const write = vi.spyOn(db.knowledge.index, 'write');
    for (let i = 0; i < 7; i++) vi.advanceTimersToNextTimer();
    expect(write.mock.calls.map(([stash]) => stash.id)).toEqual(
      ids.filter((_, i) => ![0, 3, 4].includes(i)),
    );
    finish();
    expect(count(db, 'tied_n > 0')).toBe(7);
    expect(logged()).toEqual([]);
  });

  it('gives way to another process that writes', () => {
    const db = open();
    fill(db);
    const other = new Database(join(dir, 'store.db'));
    const patience = db.knowledge.db.pragma('busy_timeout', { simple: true });
    startBuilder(db);
    other.exec('BEGIN IMMEDIATE');
    vi.advanceTimersByTime(2000);
    expect(count(db)).toBe(0);
    expect(db.knowledge.db.pragma('busy_timeout', { simple: true })).toBe(patience);
    other.exec('COMMIT');
    vi.advanceTimersByTime(50);
    expect(count(db)).toBe(1);
    finish();
    expect(count(db, 'tied_n > 0')).toBe(8);
    expect(logged()).toEqual([]);
    other.close();
  });
});

describe('later work', () => {
  let db: ClawStashDB;
  let ids: string[];
  let builder: Builder;
  beforeEach(() => {
    db = open();
    ids = fill(db);
    builder = startBuilder(db);
    finish();
  });

  it('waits in one timer, however many writes there are', () => {
    const refresh = vi.spyOn(db.knowledge.map, 'refresh');
    for (let i = 0; i < 100; i++) builder.kick();
    db.updateStash(ids[0], { state: 'Open.' });
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('starts over for a write while it works', () => {
    const refresh = vi.spyOn(db.knowledge.map, 'refresh');
    refresh.mockImplementationOnce(function* () {
      yield;
      builder.kick();
      yield;
    });
    builder.kick();
    vi.advanceTimersByTime(1100);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('looks again after two minutes, for what is due only then, and else once an hour', () => {
    const refresh = vi.spyOn(db.knowledge.map, 'refresh');
    builder.kick();
    vi.advanceTimersByTime(500);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * 60 * 1000 + 1);
    expect(refresh).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(10 * HOUR);
    expect(refresh).toHaveBeenCalledTimes(12);
  });

  it('computes all ties again once a day, when something was written', () => {
    const compute = vi.spyOn(db.knowledge.ties, 'compute');
    vi.advanceTimersByTime(48 * HOUR);
    expect(compute).not.toHaveBeenCalled();
    db.updateStash(ids[0], { description: 'New.' });
    compute.mockClear();
    vi.advanceTimersByTime(HOUR);
    expect(compute.mock.calls.map(([id]) => id).sort()).toEqual([...ids].sort());
    compute.mockClear();
    db.updateStash(ids[0], { description: 'Newer.' });
    compute.mockClear();
    vi.advanceTimersByTime(22 * HOUR);
    expect(compute).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3 * HOUR);
    expect(compute).toHaveBeenCalledTimes(8);
  });

  it('computes ties again when the store has grown by half', () => {
    const compute = vi.spyOn(db.knowledge.ties, 'compute');
    const create = () => db.createStash({ name: 'Other', files: [] }).id;
    const added = [create(), create(), create()];
    compute.mockClear();
    vi.advanceTimersByTime(1000);
    expect(compute).not.toHaveBeenCalled();
    added.push(create());
    compute.mockClear();
    vi.advanceTimersByTime(1000);
    expect(compute.mock.calls.map(([id]) => id).sort()).toEqual([...ids].sort());
  });

  it('builds everything anew after an import', () => {
    const before = derived(db);
    db.knowledge.reset();
    expect(count(db)).toBe(0);
    finish();
    expect(derived(db)).toEqual(before);
  });

  it('goes on after a failure, and tries that stash only at the next look', () => {
    db.knowledge.index.clear();
    const { index } = db.knowledge;
    const write = index.write.bind(index);
    const broken = new Set([ids[1], ids[2]]);
    const spy = vi.spyOn(index, 'write').mockImplementation((stash, uses) => {
      if (broken.has(stash.id)) throw new Error('Broken');
      write(stash, uses);
    });
    builder.kick();
    vi.advanceTimersByTime(1000);
    expect(count(db)).toBe(6);
    expect(logged()).toEqual([
      `[knowledge] builder failed at stash ${ids[1]}:`,
      '[knowledge] builder failed at 2 stashes',
    ]);
    spy.mockClear();
    builder.kick();
    vi.advanceTimersByTime(1000);
    expect(spy).not.toHaveBeenCalled();

    broken.clear();
    finish();
    expect(count(db, 'tied_n > 0')).toBe(8);
  });

  it('goes on after a failure of the map', () => {
    const refresh = vi.spyOn(db.knowledge.map, 'refresh');
    refresh.mockImplementationOnce(() => {
      throw new Error('Broken');
    });
    builder.kick();
    vi.advanceTimersByTime(500);
    expect(logged()).toEqual(['[knowledge] builder failed:']);
    finish();
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

describe('its life', () => {
  it('there is one per store', () => {
    const [one, two] = [open('one.db'), open('two.db')];
    expect(startBuilder(one)).toBe(startBuilder(one));
    expect(startBuilder(two)).not.toBe(startBuilder(one));
    expect(vi.getTimerCount()).toBe(2);
  });

  it('ends when it is stopped, and with the database', () => {
    const db = open();
    fill(db);
    const builder = startBuilder(db);
    builder.stop();
    builder.kick();
    db.knowledge.kick();
    expect(vi.getTimerCount()).toBe(0);
    expect(startBuilder(db)).not.toBe(builder);
    vi.advanceTimersByTime(500);
    db.close();
    vi.advanceTimersByTime(HOUR);
    expect(vi.getTimerCount()).toBe(0);
    expect(logged()).toEqual([]);
  });

  it('does not keep the process alive', () => {
    vi.useRealTimers();
    const timers = () => process.getActiveResourcesInfo().filter((what) => what === 'Timeout');
    const db = open();
    const before = timers().length;
    const builder = startBuilder(db);
    expect(timers()).toHaveLength(before);
    builder.stop();
  });

  it('takes an empty store', () => {
    const db = open();
    startBuilder(db);
    finish();
    runBuilderToEnd(db);
    expect(derived(db).places).toEqual([]);
    expect(logged()).toEqual([]);
  });
});
