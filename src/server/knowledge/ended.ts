/**
 * When a stash counts as ended: archived, replaced by another stash, or its
 * name ends in one of these words in brackets. One rule in two forms, for SQL
 * and for a name alone.
 */
const ENDED_WORDS = ['archived', 'archiviert', 'deprecated', 'obsolete', 'veraltet'];

const ENDED_MARK = new RegExp(`[ \\t\\r\\n]*\\[(?:${ENDED_WORDS.join('|')})\\][ \\t\\r\\n]*$`, 'i');

/** True when the name itself says so. */
export function hasEndedName(name: string): boolean {
  return ENDED_MARK.test(name);
}

/** The name without that mark. */
export function stripEndedMark(name: string): string {
  return name.replace(ENDED_MARK, '');
}

/** SQL condition for a row of `stashes`; `alias` is its alias in the query. */
export function endedSql(alias: string): string {
  const name = `rtrim(${alias}.name, ' ' || char(9, 10, 13))`;
  // SQLite's LIKE ignores ASCII case and knows no brackets, so they match literally.
  const named = ENDED_WORDS.map((word) => `${name} LIKE '%[${word}]'`).join(' OR ');
  const replaced = `EXISTS (SELECT 1 FROM stash_links ended_l WHERE ended_l.target_id = ${alias}.id AND ended_l.kind = 'replaces')`;
  return `(${alias}.archived = 1 OR ${named} OR ${replaced})`;
}
