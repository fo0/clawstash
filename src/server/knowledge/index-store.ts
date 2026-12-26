import type Database from 'better-sqlite3';
import type { Stash } from '../db-types';

/**
 * Words, tags, names, addresses and the first sentence of each stash
 * (`stash_index`, `stash_terms`). Derived: may be emptied and rebuilt anytime.
 *
 * Not built yet: writes nothing and reports nothing to do.
 */
export class IndexStore {
  constructor(protected readonly db: Database.Database) {}

  /** Replaces the rows of one stash. The caller holds the transaction. */
  write(_stash: Stash): void {}

  /** Stashes whose row is missing, of another version or of older rules. */
  stale(_limit: number): string[] {
    return [];
  }

  /** Indexed stashes whose ties were never computed. */
  untied(_limit: number): string[] {
    return [];
  }

  /** Empties everything derived: index, terms, ties and facts. */
  clear(): void {}
}
