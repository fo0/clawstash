import {
  isMarkdown,
  markdownLines,
  numberedLines,
  storedHeading,
} from '../knowledge/rules/markdown';

/** One line of a stored text file, as a search result may name it. */
export interface FileLine {
  /** 1-based. */
  number: number;
  text: string;
  /**
   * `heading` names the lines below it, `skip` is markup without a statement of
   * its own; only `text` can be shown as a passage.
   */
  kind: 'text' | 'heading' | 'skip';
  /** The nearest Markdown heading above. */
  heading?: string;
  /** Of a heading: 1 to 6, the number of its #s. */
  level?: number;
}

const HTML_LANGUAGE = /^x?html$/i;
const HTML_NAME = /\.(?:html?|xhtml)$/i;

const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * The lines of a file, numbered as stored. HTML comes without its tags; in
 * Markdown each line knows its heading.
 */
export function* readLines(
  file: { filename: string; language: string },
  content: string,
): Generator<FileLine> {
  if (!isMarkdown(file)) {
    for (const line of numberedLines(content)) yield { ...line, kind: 'text' };
    return;
  }
  let heading: string | undefined;
  for (const { number, text, kind, level } of markdownLines(content)) {
    if (kind === 'heading') {
      yield { number, text, kind, heading, level };
      heading = storedHeading(text) || undefined;
    } else {
      // Rules and the separator row of a table hold no word.
      const isText = kind !== 'fence' && WORD_CHAR.test(text);
      yield { number, text, kind: isText ? 'text' : 'skip', heading };
    }
  }
}

export function isHtml(file: { filename: string; language: string }): boolean {
  return HTML_LANGUAGE.test(file.language) || HTML_NAME.test(file.filename);
}

/**
 * Replace tags, comments, styles and scripts of an HTML text with spaces, so
 * that every line keeps its number. One pass, also over broken markup: what is
 * opened and never closed hides the rest, as in a browser.
 */
export function blankHtmlTags(html: string): string {
  const parts: string[] = [];
  let copied = 0;
  let open = html.indexOf('<');
  while (open >= 0) {
    const end = markupEnd(html, open);
    if (end > open) {
      parts.push(html.slice(copied, open), html.slice(open, end).replace(/[^\r\n]/g, ' '));
      copied = end;
    }
    open = html.indexOf('<', Math.max(end, open + 1));
  }
  parts.push(html.slice(copied));
  return parts.join('');
}

/** Where the markup that starts at `open` ends; `open` itself when it is plain text. */
function markupEnd(html: string, open: number): number {
  const after = (closing: number, length: number) => (closing < 0 ? html.length : closing + length);
  if (html.startsWith('<!--', open)) return after(html.indexOf('-->', open + 4), 3);
  if (!/[a-z/!?]/i.test(html.charAt(open + 1))) return open;
  const hidden = /^<(style|script)(?=[\s/>])/i.exec(html.slice(open, open + 8))?.[1];
  if (!hidden) return after(html.indexOf('>', open), 1);
  const closing = new RegExp(`</${hidden}(?=[\\s/>])[^>]{0,20}>`, 'gi');
  closing.lastIndex = open;
  const match = closing.exec(html);
  return match ? closing.lastIndex : html.length;
}
