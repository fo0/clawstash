import type Database from 'better-sqlite3';
import type { ChangedStash } from '../../knowledge-types';
import type { StashCards } from './cards';
import type { MapStore } from './map-store';

/**
 * What changed in a stash since a date, down to single values.
 *
 * Not built yet: nothing has changed and nothing is marked as seen.
 */
export class ChangeStore {
  constructor(
    protected readonly db: Database.Database,
    protected readonly cards: StashCards,
    /** For `ChangedStash.main`. */
    protected readonly map: MapStore,
  ) {}

  /** Stashes with a file changed after `iso`, newest first. */
  since(_iso: string, _limit: number): { items: ChangedStash[]; total: number } {
    return { items: [], total: 0 };
  }

  /** One stash; `null` when it did not change after `iso`. */
  one(id: string, iso: string): ChangedStash | null {
    return this.many([id], iso).get(id) ?? null;
  }

  /** Those of `ids` that changed after `iso`. */
  many(_ids: readonly string[], _iso: string): Map<string, ChangedStash> {
    return new Map();
  }

  seen(): string | null {
    return null;
  }

  /** Sets or removes the date and returns the one before. */
  setSeen(_until: string | null): string | null {
    return null;
  }
}
