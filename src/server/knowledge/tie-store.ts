import type Database from 'better-sqlite3';
import type { Tie } from '../../knowledge-types';
import type { StashCards } from './cards';
import type { LinkStore } from './link-store';

/**
 * Ties between stashes read from their text (`stash_ties`), with the links of
 * agents joined on top when reading.
 *
 * Not built yet: no stash has a tie.
 */
export class TieStore {
  constructor(
    protected readonly db: Database.Database,
    protected readonly cards: StashCards,
    protected readonly links: LinkStore,
  ) {}

  /** Recomputes every tie of an indexed stash. The caller holds the transaction. */
  compute(_id: string): void {}

  /** The ties shown for a stash, strongest first; `limit` is the only cut. */
  shown(id: string, limit: number): Tie[] {
    return (this.shownFor([id]).get(id) ?? []).slice(0, limit);
  }

  /** The same for several stashes in one set of queries, uncut. */
  shownFor(_ids: readonly string[]): Map<string, Tie[]> {
    return new Map();
  }
}
