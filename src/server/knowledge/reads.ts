import type Database from 'better-sqlite3';

/** SQL condition for a row of `access_log` that is a read of the stash or one of its files. */
export function isReadSql(alias: string): string {
  return `(${alias}.action = 'read' OR ${alias}.action LIKE 'read_file:%')`;
}

/** Reads per stash; a stash without any is missing in the map. */
export function countReads(db: Database.Database, ids: readonly string[]): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT l.stash_id AS id, COUNT(*) AS reads FROM access_log l
       WHERE l.stash_id IN (SELECT value FROM json_each(?)) AND ${isReadSql('l')}
       GROUP BY l.stash_id`,
    )
    .all(JSON.stringify(ids)) as { id: string; reads: number }[];
  return new Map(rows.map((row) => [row.id, row.reads]));
}
