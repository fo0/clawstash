import type { FileEncoding, FileInput } from '../types';
import { readFileForStash } from './binary';
import { formatBytes } from './format';

/**
 * Cap on a single drop / pick. Dropping a folder is easy to do by accident and
 * every accepted file becomes its own code editor in the form.
 */
export const MAX_IMPORT_FILES = 20;

/**
 * A picked file as an editor row. Text stays `utf8`; anything that is not
 * valid UTF-8 (or holds a NUL byte) is read as `base64` and is always an
 * attachment — the server forces that too.
 */
export interface ImportedFile extends FileInput {
  attachment: boolean;
  encoding: FileEncoding;
}

export interface FileImportOptions {
  /** Cap on files per pick / drop. */
  maxFiles?: number;
  /**
   * Mark every row as an attachment ("Attach file"). Without it only binary
   * files become attachments ("Import Files" / drag & drop).
   */
  attachment?: boolean;
}

export interface FileImportResult {
  /** Files that were read and are safe to add to the editor. */
  files: ImportedFile[];
  /** One human-readable line per rejected file: what was skipped and why. */
  skipped: string[];
}

/**
 * Reduce a picked file's name to something `isValidFilename` (server) accepts:
 * a bare basename, no path separators, no `..`, no control characters, capped
 * in length and never empty. A dropped folder yields names like `src/a.ts`,
 * which the server would reject outright.
 */
export function sanitizeImportedFilename(raw: string, maxLength = 255): string {
  const base = raw.split(/[/\\]/).pop() ?? '';
  const cleaned = Array.from(base)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      // C0 controls, DEL and the C1 range — the exact set the server rejects.
      return code >= 0x20 && !(code >= 0x7f && code <= 0x9f);
    })
    .join('')
    .replace(/\.{2,}/g, '.');
  // The cap counts UTF-16 units (as the server does), so a cut can land between
  // the two halves of a surrogate pair (an emoji, a rare CJK character) and
  // leave a lone high surrogate that renders as U+FFFD — drop it instead.
  const capped = cleaned
    .slice(0, maxLength)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim();
  return capped.length > 0 ? capped : 'untitled.txt';
}

/**
 * Read picked files into editor rows, rejecting what a stash cannot hold.
 *
 * Text arrives as `utf8`, binary as `base64` (see `readFileForStash`), so an
 * image or a PDF is stored byte-exact instead of being refused or mangled into
 * replacement characters.
 *
 * `maxContentLength` counts string length (the server's Zod `.max()` does too),
 * which for a base64 row is the encoded length — about 4/3 of the file size.
 * Neither UTF-8 text nor base64 is ever longer than `3 * size` characters, so
 * a byte size above `3 * maxContentLength` is over the limit for certain —
 * checked before the read so an oversized file is never decoded into memory.
 */
export async function readImportedFiles(
  selected: readonly File[],
  maxContentLength: number,
  { maxFiles = MAX_IMPORT_FILES, attachment = false }: FileImportOptions = {},
): Promise<FileImportResult> {
  const files: ImportedFile[] = [];
  const skipped: string[] = [];
  const accepted = selected.slice(0, maxFiles);
  if (selected.length > accepted.length) {
    const rest = selected.length - accepted.length;
    skipped.push(`${rest} more file${rest !== 1 ? 's' : ''} — at most ${maxFiles} per import.`);
  }
  const limit = formatBytes(maxContentLength);

  for (const file of accepted) {
    const name = sanitizeImportedFilename(file.name);
    if (file.size > maxContentLength * 3) {
      skipped.push(`${name} — ${formatBytes(file.size)}, over the ${limit} per-file limit.`);
      continue;
    }
    let read: { content: string; encoding: FileEncoding };
    try {
      read = await readFileForStash(file);
    } catch {
      skipped.push(`${name} — could not be read.`);
      continue;
    }
    if (read.content.length > maxContentLength) {
      skipped.push(
        read.encoding === 'base64'
          ? `${name} — ${formatBytes(file.size)} (${formatBytes(read.content.length)} as base64), over the ${limit} per-file limit.`
          : `${name} — ${formatBytes(read.content.length)}, over the ${limit} per-file limit.`,
      );
      continue;
    }
    files.push({
      filename: name,
      content: read.content,
      language: '',
      attachment: attachment || read.encoding === 'base64',
      encoding: read.encoding,
    });
  }
  return { files, skipped };
}
