import type Database from 'better-sqlite3';
import type { ChangedStash } from '../../knowledge-types';
import { BackupStore } from '../stores/backup-store';
import type { StashCard, StashCards } from './cards';
import { changeOfFiles, versionAt, type BaseVersion, type FileChange } from './change-files';
import type { MapStore } from './map-store';
import { readSeen, SEEN_KEY } from './seen';

/** Stashes per answer whose files are compared; the others come without values. */
const MAX_COMPARED = 60;
const MAX_CACHED = 500;

/** What changed in a stash since a date, down to single values. */
export class ChangeStore {
  /** By old version, new version and its date; the last used one is last. */
  private readonly compared = new Map<string, FileChange>();
  private readonly settings: BackupStore;

  constructor(
    protected readonly db: Database.Database,
    protected readonly cards: StashCards,
    /** For `ChangedStash.main`. */
    protected readonly map: MapStore,
  ) {
    this.settings = new BackupStore(db);
  }

  /** Stashes with a file changed after `iso`, newest first. */
  since(iso: string, limit: number): { items: ChangedStash[]; total: number } {
    const since = toStoredDate(iso);
    // A stash without files changed when it was created.
    const ids = this.db
      .prepare(
        `SELECT id FROM (
           SELECT stash_id AS id, MAX(updated_at) AS at FROM stash_files GROUP BY stash_id
           UNION ALL
           SELECT s.id, s.created_at FROM stashes s
           WHERE s.created_at > @since AND NOT EXISTS (SELECT 1 FROM stash_files f WHERE f.stash_id = s.id)
         ) WHERE at > @since ORDER BY at DESC, id`,
      )
      .pluck()
      .all({ since }) as string[];
    const changes = this.many(ids.slice(0, limit), since);
    return { items: [...changes.values()], total: ids.length };
  }

  /** One stash; `null` when it did not change after `iso`. */
  one(id: string, iso: string): ChangedStash | null {
    return this.many([id], iso).get(id) ?? null;
  }

  /** Those of `ids` that changed after `iso`, in the order of `ids`. */
  many(ids: readonly string[], iso: string): Map<string, ChangedStash> {
    const since = toStoredDate(iso);
    const cards = this.cards.read(ids);
    const changed = ids.flatMap((id) => {
      const card = cards.get(id);
      return card && card.changed_at > since ? [card] : [];
    });
    const mains = this.map.belongs(changed.map((card) => card.id));
    let toCompare = MAX_COMPARED;
    return new Map(
      changed.map((card) => {
        const isNew = card.created_at > since;
        const base = isNew ? null : versionAt(this.db, card, since);
        const change = base && toCompare-- > 0 ? this.changeOf(card, base, since) : null;
        const stash: ChangedStash = {
          id: card.id,
          name: card.name,
          sign: card.sign,
          kind: isNew ? 'new' : 'changed',
          at: card.changed_at,
          from: base?.version ?? null,
          to: card.version,
          values: [],
          more: 0,
          ...change,
          state: card.state,
          main: mains.get(card.id)?.id ?? null,
        };
        return [card.id, stash];
      }),
    );
  }

  private changeOf(card: StashCard, base: BaseVersion, since: string): FileChange {
    const key = `${base.id} ${card.version} ${card.changed_at}`;
    const change = this.compared.get(key) ?? changeOfFiles(this.db, card.id, base, since);
    this.compared.delete(key);
    this.compared.set(key, change);
    if (this.compared.size > MAX_CACHED) this.compared.delete(this.compared.keys().next().value!);
    return change;
  }

  seen(): string | null {
    return readSeen(this.db);
  }

  /** Sets or removes the date and returns the one before. */
  setSeen(until: string | null): string | null {
    const previous = this.seen();
    if (until === null) this.settings.deleteAppSetting(SEEN_KEY);
    else this.settings.setAppSetting(SEEN_KEY, toStoredDate(until));
    return previous;
  }
}

/** Stored dates are compared as text, so every date has to come in their form. */
function toStoredDate(iso: string): string {
  return new Date(iso).toISOString();
}
