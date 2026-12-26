import type Database from 'better-sqlite3';
import type { AnswerRow, CheckRow } from '../../knowledge-types';
import type { Stash } from '../db-types';
import type { StashCards } from './cards';
import { answerRows } from './fact-answer';
import { olderStatements, writtenVersions, type WrittenVersion } from './fact-check';
import { factKeys, stashRows, thingKeys, type TableRow } from './rules/tables';

/** Writes whose new versions are kept for `check`. */
const REMEMBERED_WRITES = 50;

/**
 * Rows of Markdown tables by the things they are about (`stash_facts`,
 * `stash_fact_keys`), and the names of their columns (`stash_terms`, kind `c`).
 * Derived: may be emptied and rebuilt anytime.
 */
export class FactStore {
  /** Versions the last writes brought, by stash; the latest write is last. */
  private readonly written = new Map<string, WrittenVersion[]>();

  constructor(
    protected readonly db: Database.Database,
    protected readonly cards: StashCards,
  ) {}

  /**
   * Replaces the rows of one stash. The caller holds the transaction and has
   * written its row in `stash_index`.
   */
  write(stash: Stash): void {
    const rows = stashRows(stash.files);
    this.remember(
      stash.id,
      writtenVersions(
        this.cellsOf(stash.id),
        rows.map(({ cells }) => cells),
      ),
    );
    this.db.prepare('DELETE FROM stash_facts WHERE stash_id = ?').run(stash.id);
    this.insertRows(stash, rows);
    this.replaceColumns(stash.id, rows);
  }

  /** Newest table rows about the thing a query names, one per stash. */
  answer(query: string, max: number): AnswerRow[] {
    return answerRows(this.db, this.cards, query, max);
  }

  /** Other stashes that still say an older version than the last write of this one. */
  check(id: string): CheckRow[] {
    return olderStatements(this.db, id, this.written.get(id) ?? []);
  }

  private insertRows(stash: Stash, rows: readonly TableRow[]): void {
    const changedAt = new Map(stash.files.map((file) => [file.filename, file.updated_at]));
    const insertRow = this.db.prepare(
      `INSERT INTO stash_facts (stash_id, filename, line, section, head, cells, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertKey = this.db.prepare(
      'INSERT INTO stash_fact_keys (key, first, fact_id) VALUES (?, ?, ?)',
    );
    for (const { file, line, section, head, cells } of rows) {
      const factId = insertRow.run(
        stash.id,
        file,
        line,
        section,
        JSON.stringify(head),
        JSON.stringify(cells),
        changedAt.get(file) || stash.updated_at,
      ).lastInsertRowid;
      const first = new Set(factKeys(cells[0]));
      const others = new Set(cells.slice(1).flatMap(thingKeys));
      for (const key of first) insertKey.run(key, 1, factId);
      for (const key of others) if (!first.has(key)) insertKey.run(key, 0, factId);
    }
  }

  private replaceColumns(id: string, rows: readonly TableRow[]): void {
    const n = this.db.prepare('SELECT n FROM stash_index WHERE stash_id = ?').pluck().get(id);
    if (n === undefined) return;
    this.db.prepare("DELETE FROM stash_terms WHERE n = ? AND kind = 'c'").run(n);
    const insert = this.db.prepare("INSERT INTO stash_terms (n, kind, term) VALUES (?, 'c', ?)");
    const columns = new Set(rows.flatMap((row) => row.head));
    for (const key of new Set([...columns].flatMap(factKeys))) insert.run(n, key);
  }

  private cellsOf(id: string): string[][] {
    const rows = this.db
      .prepare('SELECT cells FROM stash_facts WHERE stash_id = ?')
      .pluck()
      .all(id);
    return (rows as string[]).map((cells) => JSON.parse(cells));
  }

  private remember(id: string, versions: WrittenVersion[]): void {
    this.written.delete(id);
    this.written.set(id, versions);
    if (this.written.size > REMEMBERED_WRITES) {
      this.written.delete(this.written.keys().next().value!);
    }
  }
}
