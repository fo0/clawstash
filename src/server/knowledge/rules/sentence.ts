import { CAPS, cut, isReadable, type RuleFile } from './caps';
import { inlineText, isMarkdown, markdownLines, type MarkdownLine } from './markdown';

const LIST_OR_QUOTE = /^(?:>|[-*+][ \t]|\d{1,9}[.)][ \t])/;
/** In a paragraph only a 1 starts a numbered list: a line may well begin with "23. December". */
const NUMBER_NOT_ONE = /^(?!1[.)])\d{1,9}[.)][ \t]/;
/** Two spaces or a backslash: the author wants the line to end here. */
const HARD_BREAK = /(?: {2}|\\)\r?$/;
/** The line below makes this one a heading or the head of a table. */
const UNDERLINE = /^(?:[ \t|:-]*-[ \t|:]*|=+)$/;
/** What an `.mdx` file loads and defines stands above its text. */
const MDX_CODE = /^(?:import\s.*['"]|export\s+(?:default|const|function|let)\s)/;
const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * What a stash says first: the first paragraph in its Markdown files, else the
 * first one of its description; up to the end of its first sentence.
 */
export function firstSentence(files: readonly RuleFile[], description: string): string {
  for (const file of files) {
    if (!isReadable(file) || !isMarkdown(file)) continue;
    const prose = firstProse(file.content.slice(0, CAPS.sentenceText));
    if (prose) return untilSentenceEnd(prose);
  }
  const text = description.slice(0, CAPS.sentenceText);
  const line =
    firstProse(text) || inlineText(text.split('\n').find((l) => WORD_CHAR.test(l)) ?? '');
  return untilSentenceEnd(line);
}

/**
 * The first paragraph as one line; `''` when there is none. Headings, tables,
 * lists, quotes, code, HTML and rules are no prose.
 */
function firstProse(markdown: string): string {
  const lines = [...markdownLines(markdown)];
  const stored = markdown.split('\n');
  /** A list item or quote goes on until the next empty line. */
  let inBlock = false;
  let inComment = false;
  for (const [i, line] of lines.entries()) {
    const text = line.text.trim();
    if (inComment) {
      inComment = !text.includes('-->');
    } else if (line.kind !== 'text' || !text) {
      inBlock = false;
    } else if (text.startsWith('<!--')) {
      inComment = !text.includes('-->');
    } else if (LIST_OR_QUOTE.test(text)) {
      inBlock = true;
    } else if (!inBlock && isProse(line, lines[i + 1])) {
      if (!WORD_CHAR.test(inlineText(text, { images: false }))) continue;
      let end = i + 1;
      while (!HARD_BREAK.test(stored[end - 1]) && goesOn(lines[end], lines[end + 1])) end++;
      const paragraph = lines.slice(i, end).map((part) => part.text.trim().replace(/\\$/, ''));
      return inlineText(paragraph.join(' '), { images: false });
    }
  }
  return '';
}

/** Apart from lists and quotes, which reach further than their first line. */
function isProse(line: MarkdownLine, next: MarkdownLine | undefined): boolean {
  return (
    line.kind === 'text' &&
    !isIndented(line) &&
    !/^[|<]/.test(line.text.trim()) &&
    !MDX_CODE.test(line.text) &&
    !isUnderlined(next)
  );
}

/** Whether the paragraph above goes on in this line. */
function goesOn(line: MarkdownLine | undefined, next: MarkdownLine | undefined): boolean {
  const text = line?.text.trim();
  if (!line || !text || !isProse(line, next)) return false;
  return WORD_CHAR.test(text) && (!LIST_OR_QUOTE.test(text) || NUMBER_NOT_ONE.test(text));
}

/** Belongs to a list item above, or is code. */
function isIndented(line: MarkdownLine): boolean {
  return /^(?: {2}|\t)/.test(line.text);
}

function isUnderlined(next: MarkdownLine | undefined): boolean {
  return next?.kind === 'text' && UNDERLINE.test(next.text.trim());
}

const MIN_LENGTH = 20;
/** A stop with what closes behind it, before the start of something that is not lower case. */
const SENTENCE_END =
  /[.!?]+["”“»’')\]]*(?=\s+["„“«»‘'([]*[\p{Lu}\p{Lt}\p{Lo}\p{N}\p{Extended_Pictographic}]|$)|[。！？]+["”’」』）]*/gu;

function untilSentenceEnd(line: string): string {
  // One character more than is kept, so that the cut is not taken for the end.
  const text = cut(line, CAPS.sentence + 1);
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    if (match.index < MIN_LENGTH || end > CAPS.sentence) continue;
    if (match[0].startsWith('.') && endsInAbbreviation(text.slice(0, match.index))) continue;
    return text.slice(0, end);
  }
  return cut(text, CAPS.sentence);
}

/** Short forms a noun or a number follows. One letter ("z. B.", "e.g.") needs no entry. */
const ABBREVIATIONS = new Set(
  (
    'approx ca cf dr fig incl max min mr mrs prof st vol vs ' +
    'bzw evtl geb ggf inkl mind mio mrd nr sog str tel vgl zzgl ' +
    'jan feb mar apr jun jul aug sep sept oct okt nov dec dez'
  ).split(' '),
);

/** `before` ends where the full stop stands. */
function endsInAbbreviation(before: string): boolean {
  const word = /[\p{L}\p{N}._:/-]{0,20}$/u.exec(before)![0].toLowerCase();
  // "23. December", "3. Stage", "23.12."
  const ordinal = /^(\d{1,2})(?:\.\d{1,2})?$/.exec(word);
  if (ordinal) return Number(ordinal[1]) <= 31;
  const last = word.slice(word.lastIndexOf('.') + 1);
  return /^\p{L}$/u.test(last) || ABBREVIATIONS.has(last);
}
