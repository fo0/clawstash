import type { FileEncoding } from '../../types';
import { detectLanguageFromContent, resolvePrismLanguage } from '../../languages';
import { isAttachmentFile } from '../../utils/attachment';

/** What `Content` needs of a file. `StashFile`, `StashVersionFile` and an editor row all fit. */
export interface ContentFile {
  filename: string;
  content: string;
  language: string;
  attachment?: boolean;
  encoding?: FileEncoding;
  /** Set: the zoom of a Mermaid file is remembered per stash and file name. */
  stash_id?: string;
}

export type ContentKind = 'attachment' | 'markdown' | 'html' | 'mermaid' | 'code';

/**
 * Longest Markdown file that is rendered as a page, in characters. Parsing,
 * sanitising and laying out is one block of the main thread; above this the
 * file is shown as source, which is drawn in pieces.
 */
export const PAGE_LIMIT = 300_000;

/** Longest file that goes through Prism; above it the source is plain text. */
export const HIGHLIGHT_LIMIT = 300_000;

/** The Prism language of a file: its own, else by name, else guessed from the text. */
export function languageOf(file: ContentFile): string {
  if (isAttachmentFile(file)) return 'text';
  const named = resolvePrismLanguage(file.language, file.filename);
  // A language Prism does not know ("caddy") is still an answer: a guess from
  // its `#` comments would turn the file into a Markdown page.
  if (named !== 'text' || !/^(?:text|plain)?$/i.test(file.language.trim())) return named;
  // The start of a long file says enough, and guessing scans all it gets.
  return detectLanguageFromContent(file.content.slice(0, HIGHLIGHT_LIMIT));
}

/** Prism has one grammar for HTML, SVG and XML; plain XML is data, not a page. */
function isXml(file: ContentFile): boolean {
  const ext = /\.(\w+)$/.exec(file.filename)?.[1].toLowerCase();
  if (ext === 'xml') return true;
  if (ext === 'svg' || ext === 'html' || ext === 'htm') return false;
  return (
    file.language.toLowerCase() === 'xml' ||
    /^\s*<\?xml(?![^]*<(?:svg|html)[\s>])/i.test(file.content.slice(0, 2000))
  );
}

export function kindOf(file: ContentFile, language: string): ContentKind {
  if (isAttachmentFile(file)) return 'attachment';
  if (language === 'markdown') return 'markdown';
  if (language === 'mermaid') return 'mermaid';
  if (language === 'markup' && !isXml(file)) return 'html';
  return 'code';
}
