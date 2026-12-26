import type Database from 'better-sqlite3';

/** `app_settings` key: everything up to this moment has been seen, for the whole store. */
export const SEEN_KEY = 'seen_until';

/** Nothing marked as seen yet: what changed in this many days counts as new. */
const FIRST_DAYS = 7;

/** A date in the future, stored while the clock ran ahead, means now. */
export function readSeen(db: Database.Database): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SEEN_KEY) as
    { value: string } | undefined;
  if (!row) return null;
  const now = new Date().toISOString();
  return row.value < now ? row.value : now;
}

/**
 * Sets a date in the future to the moment before a write, which nobody can have
 * seen yet. Otherwise "now" would go past the write and hide it.
 */
export function takeSeenBack(db: Database.Database, writtenAt: string): void {
  const before = new Date(Date.parse(writtenAt) - 1).toISOString();
  db.prepare('UPDATE app_settings SET value = ? WHERE key = ? AND value > ?').run(
    before,
    SEEN_KEY,
    new Date().toISOString(),
  );
}

/** The date "changed since" means when nobody names one. */
export function defaultSince(db: Database.Database): string {
  return readSeen(db) ?? new Date(Date.now() - FIRST_DAYS * 24 * 60 * 60 * 1000).toISOString();
}
