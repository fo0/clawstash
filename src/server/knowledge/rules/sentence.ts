import { CAPS, cut, isReadable, type RuleFile } from './caps';
import { inlineText, isMarkdown, markdownLines, type MarkdownLine } from './markdown';

const LIST_OR_QUOTE = /^(?:>|[-*+][ \t]|\d{1,9}[.)][ \t])/;
/** The line below makes this one a heading or the head of a table. */
const UNDERLINE = /^(?:[ \t|:-]*-[ \t|:]*|=+)$/;
const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * What a stash says first: the first line of prose in its Markdown files, else
 * the first line of its description; up to the end of its first sentence.
 */
export function firstSentence(files: readonly RuleFile[], description: string): string {
  for (const file of files) {
    if (!isReadable(file) || !isMarkdown(file.filename)) continue;
    const prose = firstProse(file.content.slice(0, CAPS.sentenceText));
    if (prose) return untilSentenceEnd(prose);
  }
  const text = description.slice(0, CAPS.sentenceText);
  const line =
    firstProse(text) || inlineText(text.split('\n').find((l) => WORD_CHAR.test(l)) ?? '');
  return untilSentenceEnd(line);
}

/** No heading, table, list, quote, code, HTML or rule. `''` when there is none. */
function firstProse(markdown: string): string {
  const lines = [...markdownLines(markdown)];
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
    } else if (
      !inBlock &&
      !isIndented(line) &&
      !/^[|<]/.test(text) &&
      !isUnderlined(lines[i + 1])
    ) {
      const prose = inlineText(text, { images: false });
      if (WORD_CHAR.test(prose)) return prose;
    }
  }
  return '';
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
