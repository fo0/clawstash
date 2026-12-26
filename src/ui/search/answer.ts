import type { AnswerRow } from '../../knowledge-types';
import { wordsOf } from '../shared/words';

/** What a table row says, the most telling cell first. */
export interface AnswerCell {
  text: string;
  /** Heading of its column, where the cell alone says little ("52 s"). */
  label: string;
  look: 'plain' | 'strong' | 'where';
}
export interface AnswerLine {
  name: string;
  /** Old and new value, when the row holds both. */
  pair: { old: string; now: string } | null;
  cells: AnswerCell[];
}

const IP = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/;
const DATE_OR_THOUSAND = /^(?:\d\d?\.\d\d\.\d{4}|\d{1,3}\.\d{3})$/;
const isVersion = (cell: string) =>
  /^v?\d+(?:\.\d+)+$/.test(cell) && !DATE_OR_THOUSAND.test(cell) && !IP.test(cell);
/** An address, with or without a port and a path. */
const isAddress = (cell: string) =>
  !/\s/.test(cell) &&
  cell.length < 80 &&
  (IP.test(cell) ||
    /^(?:https?:\/\/)?[a-z0-9-]*[a-z][a-z0-9-]*(?:(?:\.[a-z0-9-]+)+(?::\d+)?|:\d{2,5})(?:\/\S*)?$/i.test(
      cell,
    ));
// Column names as they stand in the stores: English and German.
const PLACE_HEAD = /^(?:hosts?|server|node|address|adresse|url|runs on|läuft auf|target|ziel)$/i;
const OLD_HEAD = /^(?:before|old|was|from|vorher|bisher|alt|von)$/i;
const NEW_HEAD = /^(?:now|new|after|to|jetzt|neu|nachher|auf)$/i;
const ARROW = /^(\S*\d\S*(?: \S{1,3})?) (?:→|->|=>) (\S*\d\S*(?: \S{1,3})?)$/;

function pairOf({ head, cells }: AnswerRow) {
  const a = head.findIndex((it) => OLD_HEAD.test(it));
  const b = head.findIndex((it) => NEW_HEAD.test(it));
  if (a > 0 && b > 0 && cells[a] && cells[b] && cells[a] !== cells[b]) {
    return { old: cells[a], now: cells[b], at: [a, b] };
  }
  for (let i = 1; i < cells.length; i++) {
    const [, old, now] = ARROW.exec(cells[i]!) ?? [];
    if (old && now) return { old, now, at: [i] };
  }
  return null;
}

/** `first`: the white line on top, which says less but larger. */
export function readRow(row: AnswerRow, query: string, first: boolean): AnswerLine {
  const { head, cells } = row;
  const name = cells[0] ?? '';
  const pair = pairOf(row);
  const used = new Set([0, ...(pair?.at ?? [])]);
  const versions = cells.filter((cell, i) => i > 0 && isVersion(cell)).length;
  const out: AnswerCell[] = [];
  const put = (i: number, strong = false) => {
    const text = cells[i];
    if (!text || used.has(i)) return;
    used.add(i);
    const version = isVersion(text);
    const where = !version && (isAddress(text) || PLACE_HEAD.test(head[i] ?? ''));
    const clear = where || (version && versions < 2);
    const short = /\d/.test(text) || !/\s/.test(text);
    out.push({
      text,
      label: clear || !short ? '' : (head[i] ?? ''),
      look: where ? 'where' : strong || version ? 'strong' : 'plain',
    });
  };
  const all = cells.map((_, i) => i);
  // The other words of the search name a column or stand in a cell.
  const words = wordsOf(query.toLowerCase()).filter((word) => !name.toLowerCase().includes(word));
  all
    .filter((i) =>
      words.some((word) => `${head[i] ?? ''} ${cells[i]}`.toLowerCase().includes(word)),
    )
    .forEach((i) => put(i, true));
  if (!pair) all.filter((i) => isVersion(cells[i]!)).forEach((i) => put(i));
  all.filter((i) => isAddress(cells[i]!) || PLACE_HEAD.test(head[i] ?? '')).forEach((i) => put(i));
  if (out.length + (pair ? 1 : 0) < 2 || (first && !pair)) all.forEach((i) => put(i));
  return { name, pair: pair && { old: pair.old, now: pair.now }, cells: out };
}

/** Everything the row says, for the tooltip. */
export function tipOf({ name, file, line, head, cells }: AnswerRow): string {
  const says = cells.flatMap((cell, i) => (cell ? `${head[i] ? `${head[i]}: ` : ''}${cell}` : []));
  return [...says, '', name, `${file}:${line}`].join('\n');
}
