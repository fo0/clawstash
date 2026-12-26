import type Database from 'better-sqlite3';
import type { AnswerRow } from '../../knowledge-types';
import { MAX_QUERY_LENGTH } from '../stores/_search-query';
import type { StashCards } from './cards';
import { endedSql } from './ended';
import { factKey } from './rules/tables';
import { isLower, versionsIn } from './rules/versions';

/** A longer query is a sentence, not the name of a thing. */
const MAX_WORDS = 8;
/** Newest rows read per key and kind of cell. */
const MAX_ROWS = 100;
/** From this length on, a word also stands for longer ones it begins ("address", "addresses"). */
const MIN_PREFIX = 5;
/** "version" in many languages: a version number answers it, whatever the column is called. */
const VERSION_WORD = /^versi\p{L}*$/u;

interface Row {
  id: number;
  stash_id: string;
  filename: string;
  line: number;
  section: string;
  head: string[];
  cells: string[];
  updated_at: string;
  ended: boolean;
  /** The thing is the first cell, so the row is about it. */
  isAbout: boolean;
  /** Its texts as by `words`, once one was compared. */
  folded?: { columns: string; all: string };
}

/** The words of a query beside the thing, folded as by `words`. */
interface Rest {
  /** Each of them has to stand in the row. */
  required: string[];
  /** Too short to insist on; they only choose between rows of one stash. */
  short: string[];
}

/**
 * The newest table rows about the thing a query names, one per stash. The
 * longest run of words that names a thing counts; every other word has to stand
 * in the row, in the name of a filled column or in the heading above. A query
 * that asks for more than the rows say gets no answer.
 */
export function answerRows(
  db: Database.Database,
  cards: StashCards,
  query: string,
  max: number,
): AnswerRow[] {
  const trimmed = query.trim();
  if (trimmed.length > MAX_QUERY_LENGTH) return [];
  const asked = trimmed
    .split(/\s+/, MAX_WORDS + 5)
    .map(bare)
    .filter(Boolean);
  if (asked.length > MAX_WORDS) return [];
  const byKey = new Map<string, Row[]>();
  for (let length = asked.length; length > 0; length--) {
    for (let from = 0; from + length <= asked.length; from++) {
      const key = factKey(asked.slice(from, from + length).join(' '));
      if (!key || VERSION_WORD.test(key)) continue;
      const rest = restOf([...asked.slice(0, from), ...asked.slice(from + length)]);
      if (!byKey.has(key)) byKey.set(key, rowsOf(db, key));
      const rows = byKey.get(key)!.filter((row) => rest.required.every((word) => says(row, word)));
      if (rows.length) return toAnswers(cards, choose(rows, key, rest).slice(0, max));
    }
  }
  return [];
}

const CLOSING = new Set(`"'“”‘’).,;:?!`);

/** Without the signs of a sentence around it; `''` when nothing is left to look up. */
function bare(word: string): string {
  // A loop, as `[...]+$` tries every sign in a row of them as the start.
  let end = word.length;
  while (end > 0 && CLOSING.has(word[end - 1])) end--;
  const text = word.slice(0, end).replace(/^["'„“”‚‘’(¿¡]+/, '');
  return /[\p{L}\p{N}]/u.test(text) ? text : '';
}

function restOf(asked: string[]): Rest {
  const isShort = (word: string) => [...word].length <= 3 && !/\d/.test(word);
  return {
    required: asked.filter((word) => !isShort(word)).map(words),
    short: asked.filter(isShort).map(words),
  };
}

/** The words of a text without case, accents and signs, with a space around each. */
function words(text: string): string {
  const folded = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return ` ${(folded.match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `;
}

/** Whether folded texts have a word, or from a certain length on one that begins so. */
function standsIn(folded: string, word: string): boolean {
  const start = word.trimEnd();
  const isPrefix = start.length - start.lastIndexOf(' ') > MIN_PREFIX;
  return folded.includes(isPrefix ? start : word);
}

function says(row: Row, word: string): boolean {
  return (
    standsIn(foldedOf(row).all, word) ||
    (VERSION_WORD.test(word.trim()) && versionsIn(row.cells.slice(1).join(' | ')).length > 0)
  );
}

function foldedOf(row: Row) {
  if (!row.folded) {
    const { head, cells, section } = row;
    // An empty cell says nothing about its column.
    const isFilled = (_name: string, i: number) => /[\p{L}\p{N}]/u.test(cells[i] ?? '');
    const columns = head.filter(isFilled).map(words).join('|');
    row.folded = { columns, all: [columns, ...cells.map(words), words(section)].join('|') };
  }
  return row.folded;
}

/**
 * The newest rows for a key. Those read from an older version of a stash may be
 * wrong by now, so they are left out.
 */
function rowsOf(db: Database.Database, key: string): Row[] {
  const select = db.prepare(
    // The inner query reads no more than it needs: a common address has thousands of rows.
    `SELECT f.id, f.stash_id, f.filename, f.line, f.section, f.head, f.cells, f.updated_at,
       ${endedSql('s')} AS ended
     FROM (
       SELECT n.id FROM stash_fact_keys k JOIN stash_facts n ON n.id = k.fact_id
       WHERE k.key = ? AND k.first = ? ORDER BY n.updated_at DESC, n.id LIMIT ${MAX_ROWS}
     ) newest
     JOIN stash_facts f ON f.id = newest.id JOIN stashes s ON s.id = f.stash_id
     JOIN stash_index i ON i.stash_id = s.id AND i.version = s.version`,
  );
  return [1, 0].flatMap((first) =>
    (select.all(key, first) as StoredRow[]).map((row) => ({
      ...row,
      head: JSON.parse(row.head) as string[],
      cells: JSON.parse(row.cells) as string[],
      ended: row.ended === 1,
      isAbout: first === 1,
    })),
  );
}

type StoredRow = Omit<Row, 'head' | 'cells' | 'ended' | 'isAbout'> & {
  head: string;
  cells: string;
  ended: number;
};

/** One row per stash, the one to believe first in front. */
function choose(rows: Row[], key: string, rest: Rest): Row[] {
  const perStash = new Map<string, Row>();
  for (const row of rows) {
    const other = perStash.get(row.stash_id);
    if (!other || isBetter(row, other, key, rest)) perStash.set(row.stash_id, row);
  }
  const asksColumn = rest.required.some(
    (word) =>
      VERSION_WORD.test(word.trim()) || rows.some((row) => standsIn(foldedOf(row).columns, word)),
  );
  const chosen = [...perStash.values()].sort(
    (a, b) =>
      Number(a.ended) - Number(b.ended) ||
      (asksColumn ? Number(b.isAbout) - Number(a.isAbout) : 0) ||
      compare(b.updated_at, a.updated_at) ||
      Number(b.isAbout) - Number(a.isAbout) ||
      a.id - b.id,
  );
  // A row about the thing goes before newer ones that only mention it.
  const about = chosen.findIndex((row) => row.isAbout && row.ended === chosen[0].ended);
  if (about > 0) chosen.unshift(...chosen.splice(about, 1));
  return chosen;
}

/** Which of two rows of one stash speaks for it. */
function isBetter(row: Row, other: Row, key: string, rest: Rest): boolean {
  if (row.isAbout !== other.isAbout) return row.isAbout;
  if (row.updated_at !== other.updated_at) return row.updated_at > other.updated_at;
  const shortWords = (r: Row) => rest.short.filter((word) => says(r, word)).length;
  // "Caddy" before "Caddy (test)", which has the same key.
  const isPlain = (r: Row) => factKey(r.cells[0]) === key && !r.cells[0].endsWith(')');
  const difference =
    shortWords(row) - shortWords(other) || Number(isPlain(row)) - Number(isPlain(other));
  if (difference) return difference > 0;
  // Rows for the same thing are its history, in either direction.
  const [mine, others] = [row, other].map((r) => newestVersion(r.cells));
  if (mine !== others) return isLower(others, mine);
  return row.id < other.id;
}

function newestVersion(cells: string[]): string {
  return versionsIn(cells.slice(1).join(' | ')).reduce(
    (newest, version) => (!newest || isLower(newest, version) ? version : newest),
    '',
  );
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function toAnswers(cards: StashCards, rows: Row[]): AnswerRow[] {
  const read = cards.read(rows.map((row) => row.stash_id));
  return rows.map((row) => {
    const card = read.get(row.stash_id)!;
    return {
      id: row.stash_id,
      name: card.name,
      sign: card.sign,
      file: row.filename,
      line: row.line,
      section: row.section,
      head: row.head,
      cells: row.cells,
      updated: row.updated_at,
      ended: row.ended,
    };
  });
}
