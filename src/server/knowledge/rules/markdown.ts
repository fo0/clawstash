import { cut } from './caps';

const MARKDOWN_LANGUAGE = /^(?:markdown|md|mdx)$/i;
const MARKDOWN_NAME = /\.(?:md|mdx|markdown)$/i;
/** Fences inside lists are indented, so the depth does not matter. */
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
const MAX_HEADING_LENGTH = 300;
/** A first line `---` alone may also be a rule, so a key has to follow, or a comment and a key. */
const FRONT_MATTER_START = /^---[ \t]*\r?\n(?:#[^\n]*\n){0,9}[\w-]{1,100}[ \t]{0,20}:/;
const FRONT_MATTER_END = /\n---[ \t]*\r?(?:\n|$)/;

export interface MarkdownLine {
  /** 1-based. */
  number: number;
  /** Without the white space at its end. */
  text: string;
  /** `fence` begins or ends `code`, `meta` is front matter. */
  kind: 'text' | 'heading' | 'fence' | 'code' | 'meta';
  /** Text of the nearest heading above, `''` before the first one. */
  section: string;
  /** Of a heading: 1 to 6, the number of its #s. */
  level?: number;
}

/** The one answer to this question for search, index and `read_stash_file`. */
export function isMarkdown(file: { filename: string; language?: string }): boolean {
  return MARKDOWN_LANGUAGE.test(file.language ?? '') || MARKDOWN_NAME.test(file.filename);
}

/** Every line of a text with its number, without the white space at its end. */
export function* numberedLines(content: string): Generator<{ number: number; text: string }> {
  let number = 0;
  for (let start = 0; start <= content.length;) {
    const newline = content.indexOf('\n', start);
    const end = newline < 0 ? content.length : newline;
    yield { number: ++number, text: content.slice(start, end).trimEnd() };
    start = end + 1;
  }
}

/**
 * The lines of a Markdown text with what they are. A fence closes with the same
 * sign, at least as long; one that never closes makes the rest code.
 */
export function* markdownLines(content: string): Generator<MarkdownLine> {
  let metaLines = frontMatterLines(content);
  let section = '';
  let fence: string | null = null;
  for (const { number, text } of numberedLines(content)) {
    if (metaLines > 0) {
      metaLines--;
      yield { number, text, kind: 'meta', section };
      continue;
    }
    const marker = FENCE.exec(text)?.[1];
    const level = HEADING.exec(text)?.[1].length;
    if (fence !== null) {
      const closes = marker?.startsWith(fence) && text.trim() === marker;
      if (closes) fence = null;
      yield { number, text, kind: closes ? 'fence' : 'code', section };
    } else if (marker !== undefined && opensFence(text, marker)) {
      fence = marker;
      yield { number, text, kind: 'fence', section };
    } else if (level !== undefined) {
      section = headingText(text);
      yield { number, text, kind: 'heading', section, level };
    } else {
      yield { number, text, kind: 'text', section };
    }
  }
}

/** "```code``` in a sentence" opens nothing. */
function opensFence(line: string, marker: string): boolean {
  return marker[0] === '~' || !line.includes('`', line.indexOf(marker) + marker.length);
}

function frontMatterLines(content: string): number {
  if (!FRONT_MATTER_START.test(content)) return 0;
  const end = content.slice(3).search(FRONT_MATTER_END);
  return end < 0 ? 0 : content.slice(0, end + 4).split('\n').length;
}

/** Text of a heading without its markup, from its line or from that text itself. */
export function headingText(line: string): string {
  return inlineText(storedHeading(line));
}

/** The same with its markup, as a search result names it. */
export function storedHeading(line: string): string {
  const text = line.trimStart().replace(/^#+[ \t]*/, '');
  // Cut first: the pattern for closing #s must not run over a line of any length.
  return cut(text, MAX_HEADING_LENGTH)
    .replace(/(?:^|[ \t])#+$/, '')
    .trim();
}

// Every pattern below stops at the next opening sign or after a fixed length, so
// that a line of any length and any broken markup is read once.
const DESTINATION = String.raw`\((?:[^()]|\([^()]{0,500}\)){0,2000}\)`;
const IMAGE = new RegExp(String.raw`!\[([^[\]]*)\]${DESTINATION}`, 'g');
const LINK = new RegExp(String.raw`\[([^[\]]*)\]${DESTINATION}`, 'g');
const MARKUP = new RegExp(
  [
    '`([^`]*)`',
    String.raw`<((?:https?:\/\/|mailto:)[^<>\s]{1,2000})>`,
    String.raw`(<br\s{0,9}\/?>)`,
    String.raw`<\/?[a-z][a-z0-9-]{0,30}(?:[\s/][^<>]{0,1000})?>`,
    '~~|[*`]+',
  ].join('|'),
  'gi',
);

/**
 * What a reader sees of one line of Markdown: a link is its text, `<br>` a
 * comma; tags and the signs for bold, code and strike are gone. Code keeps every
 * sign (`*.example.com`). `images: false` drops pictures with their text.
 */
export function inlineText(line: string, { images = true } = {}): string {
  return line
    .replace(IMAGE, images ? '$1' : '')
    .replace(LINK, '$1')
    .replace(MARKUP, (_all, code?: string, url?: string, br?: string) =>
      br ? ', ' : (code ?? url ?? ''),
    )
    .trim();
}
