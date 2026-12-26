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

const MARKDOWN_LANGUAGE = /^(?:markdown|md|mdx)$/i;
const MARKDOWN_NAME = /\.(?:md|mdx|markdown)$/i;
const HTML_LANGUAGE = /^x?html$/i;
const HTML_NAME = /\.(?:html?|xhtml)$/i;

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
/** Fences inside lists are indented, so the depth does not matter. */
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const FRONT_MATTER_START = /^---[ \t]*\r?\n/;
const FRONT_MATTER_END = /\n---[ \t]*\r?(?:\n|$)/;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const MAX_HEADING_LENGTH = 160;

/**
 * The lines of a file, numbered as stored. HTML comes without its tags; in
 * Markdown each line knows its heading.
 */
export function* readLines(
  file: { filename: string; language: string },
  content: string,
): Generator<FileLine> {
  const markdown = MARKDOWN_LANGUAGE.test(file.language) || MARKDOWN_NAME.test(file.filename);
  const frontMatterEnd = markdown ? endOfFrontMatter(content) : 0;
  let heading: string | undefined;
  let fence: string | undefined;
  let number = 0;
  for (let start = 0; start <= content.length;) {
    const newline = content.indexOf('\n', start);
    const end = newline < 0 ? content.length : newline;
    const text = content.slice(start, end).trimEnd();
    const inFrontMatter = frontMatterEnd > 0 && start <= frontMatterEnd;
    start = end + 1;
    number++;
    if (!markdown) {
      yield { number, text, kind: 'text' };
      continue;
    }
    // Rules and the separator row of a table hold no word.
    const kind = WORD_CHAR.test(text) ? 'text' : 'skip';
    if (inFrontMatter) {
      yield { number, text, kind };
      continue;
    }
    const marker = fenceMarker(text);
    const level = fence === undefined ? HEADING.exec(text)?.[1].length : undefined;
    if (fence === undefined ? marker !== undefined : closesFence(text, marker, fence)) {
      fence = fence === undefined ? marker : undefined;
      yield { number, text, kind: 'skip', heading };
    } else if (level !== undefined) {
      yield { number, text, kind: 'heading', heading, level };
      heading = headingText(text) || undefined;
    } else {
      yield { number, text, kind, heading };
    }
  }
}

export function isHtml(file: { filename: string; language: string }): boolean {
  return HTML_LANGUAGE.test(file.language) || HTML_NAME.test(file.filename);
}

/**
 * Where the line that closes YAML front matter starts, 0 without any. A `#` in
 * front matter is a comment. It takes a first line `---` and a second one below.
 */
function endOfFrontMatter(content: string): number {
  if (!FRONT_MATTER_START.test(content)) return 0;
  const end = content.slice(3).search(FRONT_MATTER_END);
  return end < 0 ? 0 : end + 4;
}

function fenceMarker(line: string): string | undefined {
  const match = FENCE.exec(line);
  if (!match) return undefined;
  // "```code``` in a sentence" opens nothing.
  const isInline = match[1][0] === '`' && line.includes('`', match[0].length);
  return isInline ? undefined : match[1];
}

function closesFence(line: string, marker: string | undefined, fence: string): boolean {
  return marker !== undefined && marker.startsWith(fence) && line.trim() === marker;
}

function headingText(line: string): string {
  // Cut first: the pattern for closing #s must not run over a line of any length.
  return line
    .trimStart()
    .slice(0, MAX_HEADING_LENGTH)
    .replace(/^#+/, '')
    .replace(/[ \t]#+$/, '')
    .trim();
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
