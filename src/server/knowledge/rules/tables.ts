import { CAPS, cut, isReadable, type RuleFile } from './caps';
import { inlineText, isMarkdown, markdownLines } from './markdown';

/** A row of a Markdown table with what is needed to read it on its own. */
export interface TableRow {
  file: string;
  /** 1-based line in the stored file. */
  line: number;
  /** Text of the heading above. */
  section: string;
  head: string[];
  cells: string[];
}

const TABLE_LINE = /^ {0,3}\|/;
const SEPARATOR = /^[ \t|:-]+$/;
const CELL_BORDER = /(?<!\\)\|/;

/**
 * The rows of all tables in a Markdown file. A table is a line that starts with
 * `|` above a separator line, and ends at the first line that does not start so.
 * A row counts when its first cell and one more are filled.
 */
export function tableRows(filename: string, content: string): TableRow[] {
  if (!isMarkdown(filename)) return [];
  const rows: TableRow[] = [];
  let head: string[] | null = null;
  /** Line above, as long as no table has begun. */
  let above: string | null = null;
  for (const { number, text, kind, section } of markdownLines(wholeLines(content))) {
    if (kind !== 'text' || !TABLE_LINE.test(text)) {
      head = above = null;
    } else if (SEPARATOR.test(text) && text.includes('-')) {
      if (head === null && above !== null) head = splitRow(above);
    } else if (head === null) {
      above = text;
    } else {
      const cells = splitRow(text);
      if (!cells[0] || !cells.some((cell, i) => i > 0 && cell)) continue;
      rows.push({ file: filename, line: number, section, head, cells });
      if (rows.length === CAPS.rowsPerFile) break;
    }
  }
  return rows;
}

/** The rows of all files of a stash, up to the limits per stash. */
export function stashRows(files: readonly RuleFile[]): TableRow[] {
  const rows: TableRow[] = [];
  let textLeft: number = CAPS.readPerStash;
  for (const file of files) {
    if (!isReadable(file) || !isMarkdown(file.filename)) continue;
    if (textLeft <= 0 || rows.length >= CAPS.rowsPerStash) break;
    rows.push(...tableRows(file.filename, file.content.slice(0, textLeft)));
    textLeft -= Math.min(file.content.length, CAPS.tableText);
  }
  return rows.slice(0, CAPS.rowsPerStash);
}

/** A row cut in the middle would hold a wrong value, so it goes. */
function wholeLines(content: string): string {
  if (content.length <= CAPS.tableText) return content;
  return content.slice(0, content.lastIndexOf('\n', CAPS.tableText) + 1);
}

function splitRow(line: string): string[] {
  const row = line.trim().slice(1);
  const inner = row.endsWith('|') && !row.endsWith('\\|') ? row.slice(0, -1) : row;
  return inner
    .split(CELL_BORDER, CAPS.cellsPerRow)
    .map((cell) => cut(inlineText(cell.replaceAll('\\|', '|')), CAPS.cell));
}

const BARE_NUMBER = /^\d+(?:[.,]\d+)?$/;
const PICTOGRAMS_AROUND =
  /^[\p{Extended_Pictographic}\u{FE0F}\u{200D}\s]+|[\p{Extended_Pictographic}\u{FE0F}\u{200D}\s]+$/gu;

/** A thing the way it is looked up: "Reverse-Proxy (new)" and "reverse proxy" are one. */
export function factKey(text: string): string {
  return toKey(bareThing(text));
}

/** The keys a first cell is found by: the whole cell and its parts between commas. */
export function factKeys(cell: string): string[] {
  return uniqueKeys(bareThings(cell));
}

/**
 * The keys any other cell is found by: only what names one thing by its look,
 * an address, a host with or without port, a path or a name with a digit.
 */
export function thingKeys(cell: string): string[] {
  return uniqueKeys(bareThings(cell).filter((thing) => THING.test(thing)));
}

const THING = new RegExp(
  [
    // 192.0.2.10, 192.0.2.10:8080
    String.raw`\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?(?:\/\S*)?`,
    // login.example.com, example.com:8443/path
    String.raw`(?:[\p{L}\p{N}-]+\.)+\p{L}{2,12}(?::\d{1,5})?(?:\/\S*)?`,
    // proxy:8080
    String.raw`[a-z][a-z0-9-]*:\d{2,5}`,
    // /srv/data
    String.raw`\/[\p{L}\p{N}_./-]+`,
    // node-02
    String.raw`(?=\D*\d)[a-z][a-z0-9]*(?:-[a-z0-9]+)+`,
  ]
    .map((look) => `^${look}$`)
    .join('|'),
  'u',
);

function bareThings(cell: string): string[] {
  const text = cut(cell, CAPS.cell);
  return [text, ...text.split(',')].map(bareThing);
}

/** Lower case, without scheme, a last "(…)", a last "/" and pictograms around it. */
function bareThing(text: string): string {
  return cut(text, CAPS.cell)
    .normalize('NFC')
    .toLowerCase()
    .replace(PICTOGRAMS_AROUND, '')
    .replace(/^[a-z][a-z0-9+.-]{0,20}:\/\//, '')
    .replace(/\s*\([^()]*\)$/, '')
    .replace(/\/+$/, '')
    .trim();
}

function toKey(thing: string): string {
  const key = thing.replace(/[-_\s]+/g, ' ').trim();
  return key.length >= 2 && key.length <= 80 && !BARE_NUMBER.test(key) ? key : '';
}

function uniqueKeys(things: string[]): string[] {
  return [...new Set(things.map(toKey))].filter(Boolean).slice(0, CAPS.keysPerCell);
}
