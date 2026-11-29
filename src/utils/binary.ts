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

/** Size in bytes of a file's actual data: decoded bytes for base64, UTF-8 bytes otherwise. */
export function fileDataSize(file: { content: string; encoding?: FileEncoding }): number {
  if (file.encoding === 'base64') return base64DecodedSize(file.content);
  return new TextEncoder().encode(file.content).length;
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
 * Whether the bytes look like text: valid UTF-8 and no NUL byte. Used to keep
 * an uploaded text file as `utf8` instead of base64-encoding it.
 */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * Read a browser `File` into stash-file content: text stays `utf8`, anything
 * else becomes `base64`.
 */
export async function readFileForStash(
  file: Blob,
): Promise<{ content: string; encoding: FileEncoding }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (looksLikeText(bytes)) {
    return { content: new TextDecoder('utf-8').decode(bytes), encoding: 'utf8' };
  }
  return { content: bytesToBase64(bytes), encoding: 'base64' };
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
