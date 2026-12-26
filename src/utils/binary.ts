import type { FileEncoding } from '../types';
import { downloadTextFile, saveBlob } from './download';

/**
 * Helpers for stash files stored as base64 (`encoding: 'base64'`) and for
 * files flagged as attachments. Shared by the viewer, the editor and the
 * version views so the decode / size / download rules cannot drift.
 */

/** Byte size of the data a base64 string encodes (padding and whitespace ignored). */
export function base64DecodedSize(b64: string): number {
  const clean = b64.replace(/\s+/g, '');
  if (clean.length === 0) return 0;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

/**
 * Size of a file as the server reports it, so one stash has one size everywhere:
 * decoded bytes for base64, characters for text (`fileSizeSql` on the server).
 */
export function fileDataSize(file: { content: string; encoding?: FileEncoding }): number {
  if (file.encoding === 'base64') return base64DecodedSize(file.content);
  // SQLite counts an emoji once, a string in the browser twice.
  const pairs = file.content.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g);
  return file.content.length - (pairs?.length ?? 0);
}

/** Decode base64 into bytes. Throws on malformed input (via `atob`). */
export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Encode bytes as standard base64 (chunked, so large files do not blow the call stack). */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/**
 * Extensions whose files are text even when their bytes are not valid UTF-8.
 * Such a file without a NUL byte is decoded as Windows-1252 (a superset of
 * Latin-1), the usual encoding of a legacy Windows or German text file.
 */
export const TEXT_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  'html',
  'htm',
  'xhtml',
  'xml',
  'svg',
  'json',
  'md',
  'markdown',
  'txt',
  'csv',
  'tsv',
  'css',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'yml',
  'yaml',
  'ini',
  'log',
  'sh',
  'py',
  'sql',
  'toml',
]);

/**
 * Whether `filename` ends in one of `TEXT_FILE_EXTENSIONS` (case-insensitive).
 * Surrounding whitespace is ignored: the editor row may still hold a name the
 * save trims (`"page.html "`).
 */
export function hasTextExtension(filename: string | undefined): boolean {
  const name = filename?.trim();
  if (!name) return false;
  const dot = name.lastIndexOf('.');
  if (dot === -1) return false;
  return TEXT_FILE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/** Strict decode: the text, or null when the bytes are not valid in `encoding`. */
function decodeStrict(bytes: Uint8Array, encoding: string): string | null {
  try {
    // ignoreBOM: the caller already removed the leading BOM; a second U+FEFF
    // is content and must survive.
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Decode file bytes as text, or return null when they are not text.
 *
 * - A UTF-8 / UTF-16 LE / UTF-16 BE byte-order mark picks the encoding; the
 *   BOM is stripped and the rest must decode strictly (UTF-16 must not yield
 *   a U+0000 either, so a binary that happens to start with `FF FE` stays binary).
 * - Otherwise valid UTF-8 without a NUL byte is text.
 * - Otherwise a file with a known text extension (`TEXT_FILE_EXTENSIONS`) and
 *   no NUL byte is decoded as Windows-1252 — HTML saved by an older editor
 *   with German umlauts, for example.
 */
export function decodeTextBytes(bytes: Uint8Array, filename?: string): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const text = decodeStrict(bytes.subarray(3), 'utf-8');
    return text !== null && !text.includes('\0') ? text : null;
  }
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    const text = decodeStrict(bytes.subarray(2), bytes[0] === 0xff ? 'utf-16le' : 'utf-16be');
    return text !== null && !text.includes('\0') ? text : null;
  }
  if (bytes.includes(0)) return null;
  const utf8 = decodeStrict(bytes, 'utf-8');
  if (utf8 !== null) return utf8;
  return hasTextExtension(filename) ? new TextDecoder('windows-1252').decode(bytes) : null;
}

/**
 * Read a browser `File` into stash-file content: text stays `utf8`, anything
 * else becomes `base64`. `filename` (default: the `File`'s own name) lets a
 * known text extension rescue a non-UTF-8 file — see `decodeTextBytes`.
 */
export async function readFileForStash(
  file: Blob,
  filename: string | undefined = (file as Partial<File>).name,
): Promise<{ content: string; encoding: FileEncoding }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = decodeTextBytes(bytes, filename);
  if (text !== null) return { content: text, encoding: 'utf8' };
  return { content: bytesToBase64(bytes), encoding: 'base64' };
}

/** The fields the text / binary conversions below read and write. */
interface ConvertibleFile {
  filename: string;
  content: string;
  attachment: boolean;
  encoding: FileEncoding;
}

/**
 * Turn a base64 file back into a text file (`utf8`, not an attachment, so
 * HTML or Markdown renders again). Null when the bytes do not decode as text
 * or the content is not valid base64. The text is never longer than the
 * base64 it came from, so it cannot cross a length limit the file was under.
 */
export function toTextFile<T extends ConvertibleFile>(file: T): T | null {
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(file.content);
  } catch {
    return null;
  }
  const text = decodeTextBytes(bytes, file.filename);
  if (text === null) return null;
  return { ...file, content: text, encoding: 'utf8', attachment: false };
}

/**
 * Turn a text file into a base64 file holding its UTF-8 bytes. Base64 always
 * implies an attachment. About 4/3 longer than the text — the caller checks
 * the result against the content limit.
 */
export function toBinaryFile<T extends ConvertibleFile>(file: T): T {
  return {
    ...file,
    content: bytesToBase64(new TextEncoder().encode(file.content)),
    encoding: 'base64',
    attachment: true,
  };
}

/** Save a stash file to disk, decoding base64 content back into its original bytes. */
export function downloadStashFile(file: {
  filename: string;
  content: string;
  encoding?: FileEncoding;
}): void {
  if (file.encoding === 'base64') {
    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    saveBlob(
      new Blob([base64ToBytes(file.content)], { type: 'application/octet-stream' }),
      file.filename,
    );
    return;
  }
  downloadTextFile(file.filename, file.content);
}
