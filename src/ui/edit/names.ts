import { isAttachmentFile } from '../../utils/attachment';
import { languageOf } from '../content/kind';
import { withPlainEnds } from '../shared/lines';
import type { Row } from './form';

export interface Heading {
  text: string;
  /** 1 to 6. */
  level: number;
  /** From 1. */
  line: number;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

/** What a heading or a sentence says without its Markdown. */
const plain = (text: string): string =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*]|__|~~/g, '')
    .trim();

/** The headings of a Markdown text, without drawing it. Lines in a code block are none. */
export function headingsOf(text: string): Heading[] {
  const out: Heading[] = [];
  let fence = '';
  withPlainEnds(text)
    .split('\n')
    .forEach((line, i) => {
      const mark = FENCE.exec(line)?.[1];
      if (fence) {
        if (mark?.startsWith(fence) && line.trim() === mark) fence = '';
      } else if (mark) {
        fence = mark;
      } else {
        const found = ATX.exec(line);
        const words = found && plain(found[2]!);
        if (words) out.push({ text: words, level: found[1]!.length, line: i + 1 });
      }
    });
  return out;
}

/** A line that starts no sentence: heading, list, table, quote, code, picture, HTML, a rule. */
const NO_SENTENCE = /^\s*(?:#|[-*+] |\d+\. |\||>|`{3}|~{3}|!\[|<|[-=*_]{3,}\s*$|$)/;
/** Only the start is looked at. */
const LOOK = 20_000;

export function firstSentence(files: readonly Row[]): string {
  for (const row of files) {
    if (isAttachmentFile(row) || languageOf(row) !== 'markdown') continue;
    let fence = false;
    for (const line of row.content.slice(0, LOOK).split('\n')) {
      if (FENCE.test(line)) fence = !fence;
      if (fence || NO_SENTENCE.test(line)) continue;
      const text = plain(line);
      const end = /[.!?](?=\s|$)/.exec(text.slice(8));
      return end ? text.slice(0, end.index + 9) : text;
    }
  }
  return '';
}

const SHORT = 60;

/** A name for what has none: the first heading, else the first sentence, else the file. */
export function proposedName(files: readonly Row[]): string {
  for (const row of files) {
    if (isAttachmentFile(row) || languageOf(row) !== 'markdown') continue;
    const [first] = headingsOf(row.content.slice(0, LOOK));
    if (first) return first.text;
  }
  const says = firstSentence(files).replace(/\.$/, '');
  if (says) return says.length > SHORT ? `${says.slice(0, SHORT - 1).trimEnd()}…` : says;
  const [named] = files.filter((row) => row.content);
  return named ? named.filename.replace(/(.)\.[^.]+$/, '$1') : '';
}

/** The first file is called like the stash, until somebody gives it a name. */
export function fileNameFor(name: string, now: string): string {
  const stem = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return stem ? stem + (/\.[^.]+$/.exec(now)?.[0] ?? '') : now;
}

const ENDINGS: Record<string, string> = { markdown: '.md', json: '.json', markup: '.html' };

/** A file name for pasted text, by what it looks like. */
export function pastedName(text: string): string {
  const language = languageOf({ filename: '', content: text, language: '' });
  if (language === 'markup' && /^\s*<svg[\s>]/i.test(text)) return 'drawing.svg';
  return `notes${ENDINGS[language] ?? '.txt'}`;
}
