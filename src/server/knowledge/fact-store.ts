import type Database from 'better-sqlite3';
import type { AnswerRow, CheckRow } from '../../knowledge-types';
import type { Stash } from '../db-types';
import type { StashCards } from './cards';

/**
 * Rows of Markdown tables by the things they are about (`stash_facts`,
 * `stash_fact_keys`).
 *
 * Not built yet: no row answers.
 */
export class FactStore {
  constructor(
    protected readonly db: Database.Database,
    protected readonly cards: StashCards,
  ) {}

  /** Replaces the rows of one stash. The caller holds the transaction. */
  write(_stash: Stash): void {}

  /** Newest table rows about the thing a query names. */
  answer(_query: string, _max: number): AnswerRow[] {
    return [];
  }

  /** Other stashes that still say an older version than the last write of this one. */
  check(_id: string): CheckRow[] {
    return [];
  }
}
