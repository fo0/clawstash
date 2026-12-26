import type { FileEncoding } from '../../types';
import { readFileForStash, toBinaryFile, toTextFile } from '../../utils/binary';
import { readImportedFiles } from '../../utils/file-import';
import { formatBytes } from '../../utils/format';
import { MAX_CONTENT, MAX_FILES, rowOf, type Row } from './form';

/** Files from the disk as rows, and what was left out with the reason. */
export interface Taken<T> {
  got: T;
  skipped: string[];
}

const LIMIT = formatBytes(MAX_CONTENT);

export async function readFiles(files: File[], attachment: boolean): Promise<Taken<Row[]>> {
  const { files: read, skipped } = await readImportedFiles(files, MAX_CONTENT, { attachment });
  return { got: read.map((file) => rowOf(file)), skipped };
}

/** The one empty file a new stash starts with is a place to write, nothing to keep. */
const isPlaceholder = (rows: readonly Row[]) =>
  rows.length === 1 && !rows[0]!.was && !rows[0]!.content.trim();

export function addRows(rows: Row[], more: Row[]): Taken<Row[]> {
  const kept = isPlaceholder(rows) ? [] : rows;
  const room = Math.max(0, MAX_FILES - kept.length);
  const skipped = more
    .slice(room)
    .map((row) => `${row.filename} — a stash holds at most ${MAX_FILES} files.`);
  return { got: more.length > 0 ? [...kept, ...more.slice(0, room)] : rows, skipped };
}

/** Other bytes under the same name. A text stays editable. */
export async function replaceData(row: Row, file: File): Promise<Taken<Row | null>> {
  const over = (size: number, as = '') => ({
    got: null,
    skipped: [`${file.name} — ${formatBytes(size)}${as}, over the ${LIMIT} per-file limit.`],
  });
  // Neither text nor base64 is longer than three characters a byte.
  if (file.size > MAX_CONTENT * 3) return over(file.size);
  let read: { content: string; encoding: FileEncoding };
  try {
    read = await readFileForStash(file);
  } catch {
    return { got: null, skipped: [`${file.name} — could not be read.`] };
  }
  if (read.content.length > MAX_CONTENT) return over(read.content.length, ' as stored');
  return { got: { ...row, ...read, attachment: true }, skipped: [] };
}

/** Text to base64 and back. What is no text stays as it is. */
export function flipBinary(row: Row): Taken<Row | null> {
  const next = row.encoding === 'base64' ? toTextFile(row) : toBinaryFile(row);
  if (!next) {
    return { got: null, skipped: [`${row.filename} — does not look like text, kept as binary.`] };
  }
  if (next.content.length > MAX_CONTENT) {
    const size = formatBytes(next.content.length);
    return {
      got: null,
      skipped: [`${row.filename} — ${size} as base64, over the ${LIMIT} per-file limit.`],
    };
  }
  return { got: next, skipped: [] };
}
