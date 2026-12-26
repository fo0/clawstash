import type Database from 'better-sqlite3';

/** `app_settings` key: everything up to this moment has been seen, for the whole store. */
export const SEEN_KEY = 'seen_until';

/** Nothing marked as seen yet: what changed in this many days counts as new. */
const FIRST_DAYS = 7;

export function readSeen(db: Database.Database): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SEEN_KEY) as
    { value: string } | undefined;
  return row?.value ?? null;
}

/** The date "changed since" means when nobody names one. */
export function defaultSince(db: Database.Database): string {
  return readSeen(db) ?? new Date(Date.now() - FIRST_DAYS * 24 * 60 * 60 * 1000).toISOString();
}
