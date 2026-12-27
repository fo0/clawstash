import type Database from 'better-sqlite3';

/** SQL condition for a row of `access_log` that is a read of the stash or one of its files. */
export function isReadSql(alias: string): string {
  return `(${alias}.action = 'read' OR ${alias}.action LIKE 'read_file:%')`;
}

/** The same for a read by an agent: the web GUI also reads what it only previews. */
export function isAgentReadSql(alias: string): string {
  return `(${isReadSql(alias)} AND ${alias}.source <> 'ui')`;
}

/** Reads by agents per stash; a stash without any is missing in the map. */
export function countReads(db: Database.Database, ids: readonly string[]): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT l.stash_id AS id, COUNT(*) AS reads FROM access_log l
       WHERE l.stash_id IN (SELECT value FROM json_each(?)) AND ${isAgentReadSql('l')}
       GROUP BY l.stash_id`,
    )
    .all(JSON.stringify(ids)) as { id: string; reads: number }[];
  return new Map(rows.map((row) => [row.id, row.reads]));
}

/** The same for every stash, in half the time it takes to name them all. */
export function countAllReads(db: Database.Database): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT l.stash_id, COUNT(*) FROM access_log l WHERE ${isAgentReadSql('l')} GROUP BY l.stash_id`,
    )
    .raw()
    .all() as [string, number][];
  return new Map(rows);
}
