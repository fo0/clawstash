/**
 * Per-file encoding helpers (#802).
 *
 * A stash file's `content` is either plain text (`encoding: 'utf8'`, the
 * default) or the standard base64 encoding of arbitrary bytes
 * (`encoding: 'base64'` — images, PDFs, archives). Base64 files are always
 * attachments: shown as a plain file (name, size, download), never rendered.
 *
 * Kept free of DB / Zod imports so the validation layer, the stores, the MCP
 * server, the raw-file route and the GitHub backup can all share one
 * definition of "valid base64", "decoded size" and "what gets indexed".
 *
 * Whitespace rule: ASCII space, tab, CR and LF inside base64 content are
 * tolerated and stripped (the line wrapping `base64` / MIME encoders emit).
 * Everything else outside the standard alphabet is rejected. Stored base64 is
 * always canonical — no whitespace, `=`-padded — so the SQL size expression
 * and the backup blob upload can rely on it.
 */
import { detectLanguage } from './detect-language';

export const FILE_ENCODINGS = ['utf8', 'base64'] as const;
export type FileEncoding = (typeof FILE_ENCODINGS)[number];

// Field descriptions of the OpenAPI document (openapi.ts). The MCP tool schemas
// (tool-defs.ts) say the same in fewer words.
export const FILE_ENCODING_DESCRIPTION =
  'How `content` is encoded: "utf8" (default) for text, "base64" for binary files (images, PDFs, archives) — standard base64, padding optional, spaces and line breaks ignored. A base64 file is always stored as an attachment.';
export const FILE_ATTACHMENT_DESCRIPTION =
  'Show the file as a plain attachment (name, size, download) instead of rendering or highlighting it. Default false; always true for base64 files.';
export const FILE_UPDATED_AT_DESCRIPTION =
  'Last change to this file (content, language, attachment or encoding). Server-managed and read-only: an update that resends the file unchanged keeps it.';
export const FILE_SIZE_DESCRIPTION =
  'Content size: characters for text files, decoded bytes for base64 files';

const BASE64_WHITESPACE = /[ \t\r\n]+/g;
const BASE64_BODY = /^[A-Za-z0-9+/]*={0,2}$/;

export const INVALID_BASE64_MESSAGE =
  'Content is not valid base64 (standard alphabet A-Z a-z 0-9 + /, optional "=" padding; spaces and line breaks are ignored)';

/** Coerce an untrusted / stored value to a known encoding (`utf8` unless exactly `base64`). */
export function toFileEncoding(value: unknown): FileEncoding {
  return value === 'base64' ? 'base64' : 'utf8';
}

/**
 * True when `raw` is standard base64 once spaces / tabs / line breaks are
 * removed: alphabet `A-Z a-z 0-9 + /`, `=` padding only at the end, and a
 * length that decodes to whole bytes (padded: multiple of 4; unpadded: any
 * length except `4n + 1`). The empty string is valid (an empty file).
 */
export function isValidBase64(raw: string): boolean {
  const s = raw.replace(BASE64_WHITESPACE, '');
  if (!BASE64_BODY.test(s)) return false;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return pad > 0 ? s.length % 4 === 0 : s.length % 4 !== 1;
}

/**
 * Canonical form of valid base64: whitespace stripped, `=`-padded. Throws on
 * invalid input — `Buffer.from(…, 'base64')` silently skips foreign
 * characters, so decoding unchecked input would store different bytes than
 * the caller sent.
 */
export function canonicalBase64(raw: string): string {
  if (!isValidBase64(raw)) throw new Error(INVALID_BASE64_MESSAGE);
  return Buffer.from(raw.replace(BASE64_WHITESPACE, ''), 'base64').toString('base64');
}

/** Decoded byte count of (whitespace-free) base64 content, padded or not. */
export function base64DecodedSize(content: string): number {
  const pad = content.endsWith('==') ? 2 : content.endsWith('=') ? 1 : 0;
  return Math.floor((content.length * 3) / 4) - pad;
}

/**
 * Reported `size` of a file: decoded bytes for base64, characters for text
 * (the same `LENGTH(content)` measure every listing has always used).
 */
export function contentSize(content: string, encoding: FileEncoding): number {
  if (encoding === 'base64') return base64DecodedSize(content);
  // SQLite counts an emoji once, a string here twice.
  const pairs = content.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g);
  return content.length - (pairs?.length ?? 0);
}

/**
 * SQL twin of `contentSize` for a `stash_files` / `stash_version_files` row.
 * `(LENGTH * 3) / 4 - padding` is exact for padded and unpadded base64 alike;
 * a NULL row from a LEFT JOIN yields NULL, which `SUM` skips.
 */
export function fileSizeSql(alias = ''): string {
  const p = alias ? `${alias}.` : '';
  return `(CASE WHEN ${p}encoding = 'base64' THEN (LENGTH(${p}content) * 3) / 4 - (CASE WHEN substr(${p}content, -2) = '==' THEN 2 WHEN substr(${p}content, -1) = '=' THEN 1 ELSE 0 END) ELSE LENGTH(${p}content) END)`;
}

/** Columns for a `StashFileInfo` read (map the row with `rowToFileInfo`). */
export function fileInfoColumnsSql(alias = ''): string {
  const p = alias ? `${alias}.` : '';
  return `${p}filename, ${p}language, ${p}attachment, ${p}encoding, ${p}updated_at, ${fileSizeSql(alias)} AS size`;
}

export interface FileInfo {
  filename: string;
  language: string;
  size: number;
  attachment: boolean;
  encoding: FileEncoding;
  updated_at: string;
}

/** Map a row selected with `fileInfoColumnsSql` to the API shape. */
export function rowToFileInfo(row: Record<string, unknown>): FileInfo {
  return {
    filename: row.filename as string,
    language: (row.language as string) || '',
    size: (row.size as number) ?? 0,
    attachment: row.attachment === 1 || row.attachment === true,
    encoding: toFileEncoding(row.encoding),
    updated_at: (row.updated_at as string) || '',
  };
}

/** File summary (no content) from a full file object. */
export function toFileInfo(file: {
  filename: string;
  language: string;
  content: string;
  attachment: boolean;
  encoding: FileEncoding;
  updated_at: string;
}): FileInfo {
  return {
    filename: file.filename,
    language: file.language,
    size: contentSize(file.content, file.encoding),
    attachment: file.attachment,
    encoding: file.encoding,
    updated_at: file.updated_at,
  };
}

export interface FileInputLike {
  filename: string;
  content: string;
  language?: string;
  attachment?: boolean;
  encoding?: FileEncoding;
}

export interface NormalizedFileInput {
  filename: string;
  content: string;
  language: string;
  attachment: boolean;
  encoding: FileEncoding;
}

/**
 * Server-side normalization of a file on its way into `stash_files`:
 * `encoding` defaults to `utf8`; base64 content is canonicalized and forces
 * `attachment: true`; the language is auto-detected from the extension for
 * text only (bytes have no syntax to highlight, so base64 keeps an explicit
 * language or none).
 */
export function normalizeFileInput(file: FileInputLike): NormalizedFileInput {
  const encoding = toFileEncoding(file.encoding);
  if (encoding === 'base64') {
    return {
      filename: file.filename,
      content: canonicalBase64(file.content),
      language: file.language || '',
      attachment: true,
      encoding,
    };
  }
  return {
    filename: file.filename,
    content: file.content,
    language: file.language || detectLanguage(file.filename),
    attachment: file.attachment === true,
    encoding,
  };
}

/**
 * True when a normalized incoming file equals a stored one in every field a
 * client controls — the update then keeps the stored file's `updated_at`.
 * Filename equality is the caller's lookup key.
 */
export function isSameFile(
  next: NormalizedFileInput,
  prev: { content: string; language: string; attachment: boolean; encoding: FileEncoding },
): boolean {
  return (
    next.content === prev.content &&
    next.language === prev.language &&
    next.attachment === prev.attachment &&
    next.encoding === prev.encoding
  );
}

/** Text that full-text search may index: base64 bytes are never searchable content. */
export function indexableContent(files: { content: string; encoding?: unknown }[]): string {
  return files
    .filter((f) => toFileEncoding(f.encoding) !== 'base64')
    .map((f) => f.content)
    .join('\n');
}

/**
 * Content-Type for serving decoded base64 bytes, by extension. Deliberately
 * small: anything unknown — and SVG, which a browser would execute as an
 * active document — is served as `application/octet-stream`.
 */
const BINARY_CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  json: 'application/json',
  txt: 'text/plain',
};

export function binaryContentType(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  return BINARY_CONTENT_TYPES[filename.slice(dot + 1).toLowerCase()] ?? 'application/octet-stream';
}
