import type Database from 'better-sqlite3';
import { versionStartSql } from '../stores/version-store';
import { CAPS, type RuleFile } from './rules/caps';
import { changedValues, type ChangedValues } from './rules/changed-values';

/** Values of one stash in an answer. */
const MAX_VALUES = 3;

/** What differs between two versions of a stash. */
export interface FileChange extends Pick<ChangedValues, 'values' | 'more'> {
  /** The file that changed first. Without a line when nothing of it can be shown. */
  file?: string;
  line?: number;
  /** Files of the old version that are gone. */
  removed?: string[];
}

export interface BaseVersion {
  /** Row of `stash_versions`. */
  id: string;
  version: number;
}

/**
 * The version of a stash that was live at `since`: the newest one before the
 * current that had begun. One with an unknown start counts as begun, which
 * shows rather too little. `null` when it is no longer stored.
 */
export function versionAt(
  db: Database.Database,
  stash: { id: string; version: number },
  since: string,
): BaseVersion | null {
  const row = db
    .prepare(
      `SELECT v.id, v.version FROM stash_versions v
       WHERE v.stash_id = ? AND v.version < ? AND COALESCE(${versionStartSql('v')}, '') <= ?
       ORDER BY v.version DESC LIMIT 1`,
    )
    .get(stash.id, stash.version, since) as BaseVersion | undefined;
  return row ?? null;
}

interface FileRow {
  filename: string;
  language: string;
  encoding: string;
  attachment: number;
  now: string;
  /** `null` for a file the old version did not have. */
  old: string | null;
}

/** Compares the files changed after `since` with those of the version live then. */
export function changeOfFiles(
  db: Database.Database,
  stashId: string,
  base: BaseVersion,
  since: string,
): FileChange {
  // Files of any size are compared in the database; only what changed is read.
  const text = (alias: string) =>
    `CASE WHEN ${alias}.encoding = 'base64' OR ${alias}.attachment = 1 THEN '' ELSE substr(${alias}.content, 1, ${CAPS.changedText}) END`;
  const rows = db
    .prepare(
      `SELECT f.filename, f.language, f.encoding, f.attachment, ${text('f')} AS now,
         CASE WHEN o.id IS NULL THEN NULL ELSE ${text('o')} END AS old
       FROM stash_files f
       LEFT JOIN stash_version_files o ON o.version_id = ? AND o.filename = f.filename
       WHERE f.stash_id = ? AND f.updated_at > ? AND o.content IS NOT f.content
       ORDER BY f.sort_order`,
    )
    .all(base.id, stashId, since) as FileRow[];
  const files = rows.map((row) => ({ ...row, attachment: row.attachment === 1 }));
  const toFile = (file: (typeof files)[number], content: string): RuleFile => ({
    filename: file.filename,
    language: file.language,
    encoding: file.encoding,
    attachment: file.attachment,
    content: wholeLines(content),
  });
  const { values, more, place } = changedValues(
    files.flatMap((file) => (file.old === null ? [] : [toFile(file, file.old)])),
    files.map((file) => toFile(file, file.now)),
    MAX_VALUES,
  );
  const removed = db
    .prepare(
      `SELECT o.filename FROM stash_version_files o WHERE o.version_id = ? AND NOT EXISTS (
         SELECT 1 FROM stash_files f WHERE f.stash_id = ? AND f.filename = o.filename)
       ORDER BY o.sort_order`,
    )
    .pluck()
    .all(base.id, stashId) as string[];
  return {
    values,
    more,
    ...(place ?? (files[0] && { file: files[0].filename })),
    ...(removed.length > 0 && { removed }),
  };
}

/** A line cut in the middle would show a value nobody wrote. */
function wholeLines(content: string): string {
  if (content.length < CAPS.changedText) return content;
  return content.slice(0, content.lastIndexOf('\n', CAPS.changedText - 1) + 1);
}
