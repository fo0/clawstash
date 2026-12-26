import type Database from 'better-sqlite3';
import { endedSql } from './ended';
import { hasTies, type MapStore } from './map-store';

/** Whether ties and main stashes are computed: only then does "none" mean that there is none. */
export class Readiness {
  /** `PRAGMA data_version` when the store was last found ready. */
  private readyAt: unknown = null;
  private readonly dataVersion: Database.Statement;

  constructor(
    private readonly db: Database.Database,
    private readonly map: MapStore,
  ) {
    this.dataVersion = db.prepare('PRAGMA data_version').pluck();
  }

  /** Of the whole store. Goes through all stashes. */
  ofStore(): boolean {
    // Running stashes but no main stash: the map has not been laid out yet.
    return hasTies(this.db) && (this.map.isLaidOut() || !this.hasRunning());
  }

  /**
   * Of the store and this stash. A store stays ready until an import, so it is
   * looked at again only after `expire` or a write of another process, which may
   * have been one.
   */
  ofStash(id: string): boolean {
    const isTied = this.db
      .prepare('SELECT 1 FROM stash_index WHERE stash_id = ? AND tied_n > 0')
      .get(id);
    if (!isTied) return false;
    const version = this.dataVersion.get();
    if (this.readyAt !== version) this.readyAt = this.ofStore() ? version : null;
    return this.readyAt !== null;
  }

  expire(): void {
    this.readyAt = null;
  }

  private hasRunning(): boolean {
    const running = this.db.prepare(`SELECT 1 FROM stashes s WHERE NOT ${endedSql('s')} LIMIT 1`);
    return running.get() !== undefined;
  }
}
