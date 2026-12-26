import type Database from 'better-sqlite3';

/** Something computed from the names of all stashes, which can take a single change. */
interface NameCache {
  set(id: string, name: string): void;
  delete(id: string): void;
}

/**
 * Keeps such a cache in step with the store. Only the names that differ from
 * the last time go to it: to compute it anew for thousands of stashes would hold
 * up every write and the first request after it.
 */
export class NameWatch {
  private readonly known = new Map<string, string>();
  private version: unknown = null;
  private isCurrent = false;
  private readonly dataVersion: Database.Statement;
  private readonly names: Database.Statement;

  constructor(
    db: Database.Database,
    private readonly cache: NameCache,
  ) {
    this.dataVersion = db.prepare('PRAGMA data_version').pluck();
    this.names = db.prepare('SELECT id, name FROM stashes');
  }

  /**
   * Brings the cache up to date. Writes of another process (web and stdio share
   * the file) show in `PRAGMA data_version`, those of this one do not: they come
   * through `note` or `expire`. False when there was nothing to read.
   */
  update(): boolean {
    const version = this.dataVersion.get();
    if (this.isCurrent && version === this.version) return false;
    const gone = new Set(this.known.keys());
    for (const { id, name } of this.names.all() as { id: string; name: string }[]) {
      gone.delete(id);
      this.note(id, name);
    }
    for (const id of gone) this.note(id, null);
    this.version = version;
    this.isCurrent = true;
    return true;
  }

  /** The name a stash has now, `null` when it was deleted. */
  note(id: string, name: string | null): void {
    if (name === null) {
      if (this.known.delete(id)) this.cache.delete(id);
    } else if (this.known.get(id) !== name) {
      this.known.set(id, name);
      this.cache.set(id, name);
    }
  }

  /** Anything may have changed: the next `update` compares every name. */
  expire(): void {
    this.isCurrent = false;
  }
}
