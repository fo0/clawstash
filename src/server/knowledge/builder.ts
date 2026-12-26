import type Database from 'better-sqlite3';
import type { ClawStashDB } from '../db';
import { readForRules } from './stash-reader';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** From the start or a write to the work it left: writes come in bursts. */
const KICK_DELAY = 500;
/** After a refusal because another process is writing. */
const BUSY_DELAY = 50;
/** The map lets go of an ended main stash when it is still ended at a second look. */
const SECOND_LOOK_DELAY = 2 * MINUTE;
/** With nothing written: often enough for what is due once a day, even after a sleep. */
const IDLE_DELAY = HOUR;

/** `app_settings` key: end of the last pass over all ties. */
const PASS_KEY = 'knowledge_pass';
/** Which words are rare changes with the store, so ties are computed anew once a day. */
const PASS_EVERY = 24 * HOUR;

/** `busy`: another process writes, the same slice comes again. */
type Slice = 'busy' | void;

export interface Builder {
  /** Something may need building. Called after every write, so it must be cheap. */
  kick(): void;
  stop(): void;
}

const globalForBuilder = globalThis as unknown as {
  __clawstashBuilders?: WeakMap<ClawStashDB, Builder>;
};

/**
 * Builds index, ties and map between requests, and registers itself with
 * `db.knowledge.setBuilder`. One builder per database object, however often
 * this is called: in development this module is loaded again after a change.
 */
export function startBuilder(db: ClawStashDB): Builder {
  const builders = (globalForBuilder.__clawstashBuilders ??= new WeakMap());
  let builder = builders.get(db);
  if (!builder) {
    builder = new SliceBuilder(db);
    builders.set(db, builder);
  }
  return builder;
}

/** Everything the builder would do, at once. For tests. */
export function runBuilderToEnd(db: ClawStashDB): void {
  const work = build(db, new Set());
  while (!work.next().done);
}

/**
 * Works in small slices and rests as long as each one took. No error leaves it,
 * and its timer does not keep the process alive.
 */
class SliceBuilder implements Builder {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private work: Generator<Slice, void> | null = null;
  /** `soon`: a kick has set the timer. */
  private state: 'idle' | 'soon' | 'working' | 'stopped' = 'idle';
  private kickedMeanwhile = false;
  /** Stashes that failed: trying them after every write would fail every time. */
  private failed = new Set<string>();
  private idleDelay = IDLE_DELAY;

  constructor(private readonly db: ClawStashDB) {
    db.knowledge.setBuilder(() => this.kick());
    this.kick();
  }

  kick(): void {
    if (this.state === 'working') this.kickedMeanwhile = true;
    if (this.state !== 'idle') return;
    this.state = 'soon';
    this.wait(KICK_DELAY);
  }

  stop(): void {
    this.state = 'stopped';
    clearTimeout(this.timer);
    this.db.knowledge.setBuilder(null);
    globalForBuilder.__clawstashBuilders?.delete(this.db);
  }

  private wait(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.step(), delay);
    this.timer.unref();
  }

  private step(): void {
    if (!this.db.knowledge.db.open) return this.stop();
    const started = performance.now();
    try {
      this.work ??= this.begin();
      const { done, value } = this.work.next();
      if (!done) return this.wait(value === 'busy' ? BUSY_DELAY : performance.now() - started);
    } catch (err) {
      console.error('[knowledge] builder failed:', err);
    }
    this.end();
  }

  private begin(): Generator<Slice, void> {
    this.idleDelay = this.state === 'soon' ? SECOND_LOOK_DELAY : IDLE_DELAY;
    if (this.state === 'idle') this.failed.clear();
    this.state = 'working';
    return build(this.db, this.failed);
  }

  private end(): void {
    this.work = null;
    this.state = 'idle';
    if (!this.kickedMeanwhile) return this.wait(this.idleDelay);
    this.kickedMeanwhile = false;
    this.kick();
  }
}

/**
 * All that is left to do: first every index, as ties are read from the index of
 * both stashes, then the ties, then the map.
 *
 * Each slice is stored on its own and finds out itself whether it is still
 * needed. So the work may end anywhere and go on after another start, and
 * several processes may share it.
 */
function* build(db: ClawStashDB, failed: Set<string>): Generator<Slice, void> {
  const { db: sqlite, index, facts, ties, map } = db.knowledge;
  const began = new Date().toISOString();
  const uses = new Map<string, number>();

  yield* forEach(index.stale(), (id) => {
    const stash = index.isStale(id) ? readForRules(sqlite, id) : null;
    if (!stash) return;
    index.write(stash, uses);
    facts.write(stash);
  });
  yield* forEach(index.untied(), (id) => {
    if (index.isUntied(id)) ties.compute(id);
  });

  const isPass = isPassDue(db);
  yield* forEach(isPass ? index.writtenBefore(began) : index.outgrown(), (id) => {
    const stash = index.isWrittenBefore(id, began) ? readForRules(sqlite, id) : null;
    if (!stash) return;
    index.write(stash, uses);
    ties.compute(id);
  });
  if (isPass) {
    const save = () => db.setAppSetting(PASS_KEY, new Date().toISOString());
    while (!writeNow(sqlite, save)) yield 'busy';
  }

  yield* map.refresh();

  function* forEach(ids: string[], work: (id: string) => void): Generator<Slice, void> {
    let failures = 0;
    for (const id of ids) {
      if (failed.has(id)) continue;
      try {
        while (!writeNow(sqlite, () => work(id))) yield 'busy';
      } catch (err) {
        failed.add(id);
        if (failures++ === 0) console.error(`[knowledge] builder failed at stash ${id}:`, err);
      }
      yield;
    }
    if (failures > 1) console.error(`[knowledge] builder failed at ${failures} stashes`);
  }
}

/** Something was written since the last pass, and that is a day ago. */
function isPassDue(db: ClawStashDB): boolean {
  const last = db.getAppSetting(PASS_KEY) ?? '';
  const age = Date.now() - Date.parse(last);
  // Also without a pass so far, and when the clock was ahead then.
  if (age >= 0 && age < PASS_EVERY) return false;
  return db.knowledge.index.isWrittenSince(last);
}

/**
 * One transaction that holds the write lock from its start. False when another
 * process holds it: waiting here would stop every request of this one.
 */
function writeNow(sqlite: Database.Database, work: () => void): boolean {
  const patience = sqlite.pragma('busy_timeout', { simple: true });
  sqlite.pragma('busy_timeout = 0');
  try {
    sqlite.transaction(work).immediate();
    return true;
  } catch (err) {
    if (err instanceof Error && 'code' in err && String(err.code).startsWith('SQLITE_BUSY')) {
      return false;
    }
    throw err;
  } finally {
    sqlite.pragma(`busy_timeout = ${patience}`);
  }
}
