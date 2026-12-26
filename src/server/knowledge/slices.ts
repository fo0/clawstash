import type Database from 'better-sqlite3';

/** How a slice of background work ends. `busy`: another process writes, the same slice comes again. */
export type Slice = 'busy' | void;

/**
 * One transaction that holds the write lock from its start. False when another
 * process holds it: waiting here would stop every request of this one.
 */
export function writeNow(db: Database.Database, work: () => void): boolean {
  const patience = db.pragma('busy_timeout', { simple: true });
  db.pragma('busy_timeout = 0');
  try {
    db.transaction(work).immediate();
    return true;
  } catch (err) {
    if (err instanceof Error && 'code' in err && String(err.code).startsWith('SQLITE_BUSY')) {
      return false;
    }
    throw err;
  } finally {
    db.pragma(`busy_timeout = ${patience}`);
  }
}

/** The same as slices: it comes again until the lock is free. */
export function* writeInTurn(db: Database.Database, work: () => void): Generator<Slice, void> {
  while (!writeNow(db, work)) yield 'busy';
}
