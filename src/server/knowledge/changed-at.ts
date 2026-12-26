/**
 * SQL expression: when the files of a stash last changed, for a stash without
 * files when it was created. A file that an update left out counts with the date
 * of that update.
 */
export function changedAtSql(alias: string): string {
  return `MAX(
    COALESCE(NULLIF(
      (SELECT MAX(f.updated_at) FROM stash_files f WHERE f.stash_id = ${alias}.id), ''
    ), ${alias}.created_at),
    COALESCE(${alias}.files_removed_at, '')
  )`;
}
