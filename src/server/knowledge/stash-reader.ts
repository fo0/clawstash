import type Database from 'better-sqlite3';
import type { Stash } from '../db-types';
import { rowToStashFile, rowToStashListItem, safeParseMetadata } from '../stores/_parsers';
import { CAPS } from './rules/caps';

/** UTF-8 needs at most this many bytes per character. */
const MAX_BYTES_PER_CHARACTER = 4;

/**
 * A stash as the rules need it: only as much of a big file as one of them
 * reads, and nothing of a file none of them reads. `null` when it is gone.
 */
export function readForRules(db: Database.Database, id: string): Stash | null {
  const row = db.prepare('SELECT * FROM stashes WHERE id = ?').get(id) as
    Record<string, unknown> | undefined;
  if (!row) return null;
  // Smaller files as they are: `substr` ends at a NUL character, the content does not.
  const files = db
    .prepare(
      `SELECT id, stash_id, filename, language, sort_order, attachment, encoding, updated_at,
         CASE WHEN encoding = 'base64' OR attachment = 1 THEN ''
              WHEN octet_length(content) > @bytes THEN substr(content, 1, @characters)
              ELSE content END AS content
       FROM stash_files WHERE stash_id = @id ORDER BY sort_order`,
    )
    .all({
      id,
      // One more than is read, so that the rules see where a file goes on.
      characters: CAPS.tableText + 1,
      bytes: CAPS.tableText * MAX_BYTES_PER_CHARACTER,
    }) as Record<string, unknown>[];
  return {
    ...rowToStashListItem(row),
    metadata: safeParseMetadata(row.metadata),
    files: files.map(rowToStashFile),
  };
}
