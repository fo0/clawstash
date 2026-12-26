import type Database from 'better-sqlite3';

/** Columns of every table, shadow tables of the search index included. */
export function columnsOf(db: Database.Database): Record<string, string[]> {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .pluck()
    .all() as string[];
  return Object.fromEntries(
    tables.map((table) => [
      table,
      (db.pragma(`table_info(${table})`) as { name: string }[]).map((column) => column.name),
    ]),
  );
}

/**
 * Every row of these columns as SQL literals, so that a changed type or byte
 * shows as well as a changed value.
 */
export function dump(
  db: Database.Database,
  columns: Record<string, string[]> = columnsOf(db),
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(columns).map(([table, names]) => {
      const row = names.map((name) => `quote("${name}")`).join(` || ', ' || `);
      return [table, (db.prepare(`SELECT ${row} FROM ${table}`).pluck().all() as string[]).sort()];
    }),
  );
}
