import type Database from 'better-sqlite3';
import type { BelongsTo } from '../../knowledge-types';
import type { StashCards } from './cards';
import type { LinkStore } from './link-store';
import type { TieStore } from './tie-store';

/** A main stash with its place (`map_places`). */
export interface MainRow {
  id: string;
  cell: number;
  size: 1 | 2 | 3;
}

/**
 * The main stashes, their places on the map and what hangs on them.
 *
 * Not built yet: there are no main stashes.
 */
export class MapStore {
  constructor(
    protected readonly db: Database.Database,
    protected readonly cards: StashCards,
    protected readonly ties: TieStore,
    protected readonly links: LinkStore,
  ) {}

  /** Fills free cells and swaps main stashes, one slice of work per step. */
  *refresh(): Generator<void, void> {}

  mains(): MainRow[] {
    return [];
  }

  /** The main stash each of `ids` hangs on; one without is missing in the map. */
  belongs(_ids: readonly string[]): Map<string, BelongsTo> {
    return new Map();
  }
}
