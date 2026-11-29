import type { FileEncoding } from '../types';

/**
 * Viewer-side rules for files flagged as attachments (`attachment: true`) or
 * stored as base64. Such a file is shown as a compact card — name, size, type,
 * download — instead of being highlighted or rendered: base64 text is noise to
 * read and expensive to run through Prism or the Markdown pipeline.
 */

interface AttachmentLike {
  filename: string;
  attachment?: boolean;
  encoding?: FileEncoding;
}

/** Whether a file is shown as an attachment card instead of its content. */
export function isAttachmentFile(file: AttachmentLike): boolean {
  return file.attachment === true || file.encoding === 'base64';
}

/** Whether a file's content is base64-encoded bytes rather than text. */
export function isBinaryFile(file: { encoding?: FileEncoding }): boolean {
  return file.encoding === 'base64';
}

/**
 * Short type hint for an attachment card: the upper-cased extension (when the
 * name has one) and whether the stored data is binary or text — e.g.
 * `PNG · binary`, `LOG · text`, `binary`.
 */
export function attachmentTypeHint(file: AttachmentLike): string {
  const kind = isBinaryFile(file) ? 'binary' : 'text';
  const base = file.filename.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  // A leading dot is a hidden file (".env"), not an extension.
  const ext = dot > 0 && dot < base.length - 1 ? base.slice(dot + 1) : '';
  return ext && ext.length <= 10 ? `${ext.toUpperCase()} · ${kind}` : kind;
}
