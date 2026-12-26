import { blankHtmlTags, isHtml } from '../../stores/_search-lines';
import type { ChangedValue } from '../../../knowledge-types';
import { CAPS, isReadable, type RuleFile } from './caps';
import {
  headingText,
  inlineText,
  isMarkdown,
  markdownLines,
  numberedLines,
  type MarkdownLine,
} from './markdown';
import { tableRows } from './tables';

export interface ChangedValues {
  values: ChangedValue[];
  /** Changed values beyond `values`. */
  more: number;
  /** Where the first value stands now, else the first line that differs; `null` when files only went. */
  place: Place | null;
}

export interface Place {
  file: string;
  /** 1-based. */
  line: number;
}

/** What a value stands in. The lower one is shown first. */
const RANK = { table: 0, keyValue: 1, line: 2 } as const;

/** One place in a stash that can hold a value. */
interface Slot extends Place {
  rank: (typeof RANK)[keyof typeof RANK];
  value: string;
  /** Row and column, the key, or the line up to the value. */
  label: string;
  column?: string;
  /** For a line: what names the value when nothing stands before it. */
  section?: string;
}

/** `null` marks a place that occurs twice, where old and new cannot be matched. */
type Slots = Map<string, Slot | null>;

interface Change extends Slot {
  old: string;
  /** Words before the one number that changed in a longer cell. */
  before: string;
  score: number;
}

/**
 * Old and new values between two states of a stash: same place, other value.
 * No diff and no language; what was only dated anew is no change.
 */
export function changedValues(
  before: readonly RuleFile[],
  after: readonly RuleFile[],
  max = 3,
): ChangedValues {
  const old = new Map(before.map((file) => [file.filename, file]));
  const changed = after.filter((file) => {
    const previous = old.get(file.filename);
    return previous !== undefined && previous.content !== file.content;
  });
  const compared = changed.filter(isReadable).slice(0, CAPS.changedFiles);
  const oldSlots = slotsOf(compared.map((file) => old.get(file.filename)!).filter(isReadable));

  const changes: Change[] = [];
  const pairs = new Set<string>();
  for (const [key, slot] of slotsOf(compared)) {
    const previous = oldSlots.get(key);
    const change = slot && previous && changeOf(previous, slot);
    if (!change) continue;
    const pair = `${change.old}\u0001${change.value}`;
    if (pairs.has(pair)) continue;
    pairs.add(pair);
    changes.push(change);
  }
  changes.sort((a, b) => a.score - b.score);

  const perRow = new Map<string, number>();
  for (const { label } of changes) perRow.set(label, (perRow.get(label) ?? 0) + 1);
  const [first] = changes;
  return {
    values: changes.slice(0, max).map((change) => ({
      label: labelOf(change, perRow.get(change.label)! > 1),
      old: change.old,
      now: change.value,
    })),
    more: Math.max(0, changes.length - max),
    place: first ? { file: first.file, line: first.line } : firstDifference(old, changed, after),
  };
}

function slotsOf(files: readonly RuleFile[]): Slots {
  const slots: Slots = new Map();
  let textLeft: number = CAPS.readPerStash;
  let linesLeft: number = CAPS.changedLines;
  for (const file of files) {
    if (textLeft <= 0 || linesLeft <= 0) break;
    const content = file.content.slice(0, CAPS.changedText);
    textLeft -= content.length;
    addTableSlots(slots, file, content);
    for (const line of proseLines(file, content)) {
      if (linesLeft-- <= 0) break;
      if (line.text) addLineSlots(slots, file.filename, line);
    }
  }
  return slots;
}

function add(slots: Slots, key: (string | number)[], slot: Slot): void {
  const joined = key.join('\u0001');
  slots.set(joined, slots.has(joined) ? null : slot);
}

function addTableSlots(slots: Slots, file: RuleFile, content: string): void {
  const { filename } = file;
  const rows = tableRows({ ...file, content });
  const seen = new Map<string, number>();
  const rowKey = (section: string, first: string) => `${section}\u0001${first}`;
  for (const { section, cells } of rows) {
    const key = rowKey(section, cells[0]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const { section, head, cells, line } of rows) {
    if (seen.get(rowKey(section, cells[0]))! > 1) continue;
    for (let i = 1; i < cells.length; i++) {
      const column = head[i] ?? '';
      add(slots, [filename, 'table', section, cells[0], column || i], {
        file: filename,
        line,
        rank: RANK.table,
        value: cells[i],
        label: cells[0],
        column,
      });
    }
  }
}

const LIST_MARK = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
/** `Key: value`, `key = value`, `KEY=value` */
const KEY_VALUE =
  /^([\p{L}_][\p{L}\p{N}_ ./-]{0,40}?) ?[:=] (\S.*)$|^([A-Z][A-Z0-9_]{2,40})=(.*)$/u;
const MAX_NUMBERS = 6;

interface ProseLine {
  number: number;
  text: string;
  section: string;
}

function addLineSlots(slots: Slots, file: string, { number: line, text, section }: ProseLine) {
  const keyValue = KEY_VALUE.exec(text);
  const key = keyValue && (keyValue[1] ?? keyValue[3]);
  const value = keyValue && (keyValue[2] ?? keyValue[4]);
  if (key && value !== null && value.length <= CAPS.changedValue) {
    const slot = { file, line, rank: RANK.keyValue, value, label: key };
    add(slots, [file, 'key', section, key], slot);
    return;
  }
  const numbers = numbersIn(text);
  if (numbers.length === 0 || numbers.length > MAX_NUMBERS) return;
  const blanked = text.replace(NUMBER, BLANK);
  numbers.forEach(({ value: number, index }, i) => {
    const label = text.slice(0, index);
    const slot = { file, line, rank: RANK.line, value: number, label, section };
    add(slots, [file, 'line', section, blanked, i], slot);
  });
}

/** The lines without markup; `''` where a line is part of a table or too long to compare. */
function* proseLines(file: RuleFile, content: string): Generator<ProseLine> {
  if (isMarkdown(file)) {
    for (const line of markdownLines(content)) {
      yield { number: line.number, text: tidy(visibleText(line)), section: line.section };
    }
    return;
  }
  const html = isHtml({ filename: file.filename, language: file.language ?? '' });
  /** In a config file a comment is the closest thing to a heading. */
  let section = '';
  for (const { number, text } of numberedLines(html ? blankHtmlTags(content) : content)) {
    if (/^ {0,3}#{1,6}[ \t]/.test(text)) section = headingText(text);
    // The blanks of removed tags do not count.
    const line = tidy(text.replace(LIST_MARK, ''));
    yield { number, text: line.length <= CAPS.changedLine ? line : '', section };
  }
}

function visibleText({ text, kind }: MarkdownLine): string {
  if (kind === 'heading' || text.length > CAPS.changedLine) return '';
  if (kind === 'code' || kind === 'fence') return text;
  return /^[ \t]*\|/.test(text) ? '' : inlineText(text.replace(LIST_MARK, ''));
}

function tidy(line: string): string {
  return line.replace(/\s+/g, ' ').trim();
}

const NOT_IN_WORD = String.raw`(?<![\p{L}\p{N}])`;
const ENDS_WORD = String.raw`(?![\p{L}\p{N}])`;
const YEAR = String.raw`(?:19|20)\d\d`;
/** Dates and times in the shapes texts use; month names of any language. */
const DATE = [
  String.raw`\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d[\d:.]{0,16}(?:Z|[+-]\d\d:?\d\d)?)?${ENDS_WORD}`,
  String.raw`(?:0[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])\.\d\d(?!\.?[\p{L}\p{N}])`,
  String.raw`\d{1,2}\.\d{1,2}\.(?: ?${YEAR})?${ENDS_WORD}`,
  String.raw`(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?${ENDS_WORD}`,
  String.raw`\d{1,2}\.? \p{L}{3,12}\.? ${YEAR}${ENDS_WORD}`,
  String.raw`\p{L}{3,12}\.? \d{1,2},? ${YEAR}${ENDS_WORD}`,
].join('|');
/** A number with what belongs to it: `v2.11.9`, `8080:80`, `64 MB`. */
const VALUE = String.raw`v?\d[\p{L}\p{N}]*(?:[.:/,-][\p{L}\p{N}]+)*(?:\s?(?:%|[KMGT]i?B|ms|s|min|h|d|px|€|\$)${ENDS_WORD})?`;
const NUMBER = new RegExp(`${NOT_IN_WORD}(?:(?<date>${DATE})|${VALUE})`, 'gu');
const BLANK = '§';

function numbersIn(text: string): { value: string; index: number; isDate: boolean }[] {
  if (!/\d/.test(text)) return [];
  return Array.from(text.matchAll(NUMBER), (match) => ({
    value: match[0],
    index: match.index,
    isDate: match.groups!.date !== undefined,
  }));
}

/** `null` when nothing but dates changed, or the value is empty or too long to show. */
function changeOf(previous: Slot, slot: Slot): Change | null {
  let old = previous.value;
  let value = slot.value;
  let before = '';
  if (old === value || !old || !value) return null;
  if (old.length > CAPS.changedValue || value.length > CAPS.changedValue) return null;

  if (old.replace(NUMBER, BLANK) === value.replace(NUMBER, BLANK)) {
    const oldNumbers = numbersIn(old);
    const numbers = numbersIn(value);
    const at = numbers.findIndex((n, i) => !n.isDate && n.value !== oldNumbers[i].value);
    if (at < 0) return null;
    const [oldNumber, number] = [oldNumbers[at].value, numbers[at].value];
    // "Caddy 2.11.9 (caddy:2.11.9-alpine)" says one new number twice.
    const isOnlyChange = numbers.every(
      (n, i) =>
        n.isDate ||
        n.value === oldNumbers[i].value ||
        n.value === oldNumbers[i].value.replace(oldNumber, () => number),
    );
    if (isOnlyChange) {
      before = value.slice(0, numbers[at].index);
      [old, value] = [oldNumber, number];
    }
  }
  const hasDigit = /\d/.test(old + value);
  const score = slot.rank + (hasDigit ? 0 : 1) - (/\d\.\d/.test(value) ? 0.5 : 0);
  return { ...slot, old, value, before, score };
}

function labelOf(change: Change, severalInRow: boolean): string {
  let label = change.label;
  if (change.rank === RANK.line) {
    label = lastWords(change.label) || change.section || '';
  } else if (change.rank === RANK.table) {
    const words = lastWords(change.before);
    if (words) label = words;
    else if (severalInRow && change.column) label = `${label} · ${change.column}`;
  }
  return label.slice(0, CAPS.changedLabel).trim();
}

const LABEL_EDGE = /^["'„“”([]+|["'„“”)\]\s:=(@–—,;-]+$/g;

/** "RAM" and "S3" name a value, "on" and "of" do not. */
function isFiller(word: string): boolean {
  return word.length <= 3 && !/\d|\p{Lu}.*\p{Lu}/u.test(word);
}

/** The last two words of the clause that leads to a value, from the first that can name it. */
function lastWords(text: string): string {
  const clause = text
    .replace(NUMBER, '')
    .replace(LABEL_EDGE, '')
    .split(/[.;:,(] /)
    .at(-1)!;
  const words = clause.trim().split(' ').slice(-2);
  while (words.length > 0 && isFiller(words[0])) words.shift();
  return words.join(' ').replace(LABEL_EDGE, '');
}

function firstDifference(
  old: Map<string, RuleFile>,
  changed: readonly RuleFile[],
  after: readonly RuleFile[],
): Place | null {
  const [file] = changed;
  if (!file) {
    const added = after.find(({ filename }) => !old.has(filename));
    return added ? { file: added.filename, line: 1 } : null;
  }
  const same = commonPrefixLength(old.get(file.filename)!.content, file.content);
  let line = 1;
  for (let at = file.content.indexOf('\n'); at >= 0 && at < same; line++) {
    at = file.content.indexOf('\n', at + 1);
  }
  return { file: file.filename, line };
}

/** By halves, as comparing slices is far faster than comparing characters. */
function commonPrefixLength(a: string, b: string): number {
  let low = 0;
  let high = Math.min(a.length, b.length);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (a.slice(low, middle) === b.slice(low, middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}
