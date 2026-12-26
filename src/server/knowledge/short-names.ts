import type Database from 'better-sqlite3';
import { splitName } from './rules/names';

/** Shorter than this, a part of a name says too little to stand alone. */
const MIN_PART = 3;
const UNTITLED = 'Untitled';

/** Occurrences, ignoring case. */
class Counter {
  private readonly counts = new Map<string, number>();

  add(text: string): void {
    const key = text.toLowerCase();
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }

  of(text: string): number {
    return this.counts.get(text.toLowerCase()) ?? 0;
  }
}

/**
 * Short names for all stashes at once: only what tells a stash from the others.
 *
 * - The part before the first separator, when no other name starts with it.
 * - Else what follows: up to its next separator when that is unique, else all of it.
 * - Where two still read the same: `head · rest`.
 */
export function shortNames(stashes: { id: string; name: string }[]): Map<string, string> {
  const heads = new Counter();
  const seconds = new Counter();
  const parts = stashes.map(({ id, name }) => {
    const [head, rest] = splitName(name);
    const second = rest && splitName(rest)[0];
    heads.add(head);
    if (rest) seconds.add(second);
    return { id, head, rest, second };
  });

  const signs = new Counter();
  const chosen = parts.map((part) => {
    const { head, rest, second } = part;
    let sign = head;
    if (rest && heads.of(head) > 1) {
      const alone = second.length >= MIN_PART && seconds.of(second) === 1 && heads.of(second) === 0;
      sign = alone ? second : rest;
    }
    signs.add(sign);
    return { ...part, sign };
  });

  return new Map(
    chosen.map(({ id, head, rest, sign }) => {
      const full = rest && signs.of(sign) > 1 ? `${head} · ${rest}` : sign;
      return [id, full || UNTITLED];
    }),
  );
}

/**
 * Short names of the store, kept in the process. `clear` after a write of this
 * process; writes of another one (web and stdio share the file) show in
 * `PRAGMA data_version`.
 */
export class ShortNames {
  private names: Map<string, string> | null = null;
  private version: unknown = null;
  private readonly dataVersion: Database.Statement;

  constructor(private readonly db: Database.Database) {
    this.dataVersion = db.prepare('PRAGMA data_version').pluck();
  }

  /** `''` for an unknown stash. */
  get(id: string): string {
    const version = this.dataVersion.get();
    if (this.names === null || version !== this.version) {
      const rows = this.db.prepare('SELECT id, name FROM stashes').all();
      this.names = shortNames(rows as { id: string; name: string }[]);
      this.version = version;
    }
    return this.names.get(id) ?? '';
  }

  clear(): void {
    this.names = null;
  }
}
