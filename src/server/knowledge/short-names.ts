import type Database from 'better-sqlite3';
import { NameWatch } from './name-watch';
import { splitName } from './rules/names';

/** Shorter than this, a part of a name says too little to stand alone. */
const MIN_PART = 3;
const UNTITLED = 'Untitled';

/** Stashes by a part of their names in lower case. */
class ByPart {
  private readonly ids = new Map<string, Set<string>>();

  add(part: string, id: string): void {
    const ids = this.ids.get(part);
    if (ids) ids.add(id);
    else this.ids.set(part, new Set([id]));
  }

  delete(part: string, id: string): void {
    const ids = this.ids.get(part);
    if (ids?.delete(id) && ids.size === 0) this.ids.delete(part);
  }

  of(part: string): ReadonlySet<string> {
    return this.ids.get(part) ?? NONE;
  }
}

const NONE: ReadonlySet<string> = new Set();

interface Parts {
  head: string;
  rest: string;
  /** `rest` up to its next separator. */
  second: string;
  /** What the short name is made of. */
  sign: string;
  /** To compare by: names that differ only in case are the same. */
  key: { head: string; second: string; sign: string };
}

/**
 * Short names for all stashes: only what tells a stash from the others.
 *
 * - The part before the first separator, when no other name starts with it.
 * - Else what follows: up to its next separator when that is unique, else all of it.
 * - Where two still read the same: `head · rest`.
 *
 * Takes one name at a time, for the time of a few stashes however many there are.
 */
class Signs {
  private readonly parts = new Map<string, Parts>();
  private readonly heads = new ByPart();
  private readonly seconds = new ByPart();
  private readonly signs = new ByPart();

  /** `''` for an unknown stash. */
  of(id: string): string {
    const parts = this.parts.get(id);
    if (!parts) return '';
    const { head, rest, sign, key } = parts;
    return (rest && this.signs.of(key.sign).size > 1 ? `${head} · ${rest}` : sign) || UNTITLED;
  }

  set(id: string, name: string): void {
    this.delete(id);
    const [head, rest] = splitName(name);
    const second = rest && splitName(rest)[0];
    const key = { head: head.toLowerCase(), second: second.toLowerCase(), sign: '' };
    const parts = { head, rest, second, sign: '', key };
    const others = this.touchedBy(parts);
    this.heads.add(key.head, id);
    if (rest) this.seconds.add(key.second, id);
    this.parts.set(id, parts);
    this.choose(id);
    for (const other of others) this.choose(other);
  }

  delete(id: string): void {
    const parts = this.parts.get(id);
    if (!parts) return;
    const { key } = parts;
    const others = this.touchedBy(parts);
    this.heads.delete(key.head, id);
    this.seconds.delete(key.second, id);
    this.signs.delete(key.sign, id);
    this.parts.delete(id);
    for (const other of others) this.choose(other);
  }

  /**
   * The stashes whose sign may change when a name with these parts comes or goes.
   * A sign asks whether a part is the only one of its kind, so nothing changes
   * where three or more names have it.
   */
  private touchedBy({ key }: Parts): string[] {
    const touched: string[] = [];
    for (const ids of [
      this.heads.of(key.head),
      this.seconds.of(key.head),
      this.seconds.of(key.second),
    ]) {
      if (ids.size < 3) touched.push(...ids);
    }
    return touched;
  }

  private choose(id: string): void {
    const parts = this.parts.get(id);
    if (!parts) return;
    const { head, rest, second, key } = parts;
    this.signs.delete(key.sign, id);
    const isShared = rest !== '' && this.heads.of(key.head).size > 1;
    const isUnique = this.seconds.of(key.second).size === 1 && this.heads.of(key.second).size === 0;
    parts.sign = !isShared ? head : isUnique && second.length >= MIN_PART ? second : rest;
    key.sign = parts.sign.toLowerCase();
    this.signs.add(key.sign, id);
  }
}

/** The short names of these stashes and no others. */
export function shortNames(stashes: { id: string; name: string }[]): Map<string, string> {
  const signs = new Signs();
  for (const { id, name } of stashes) signs.set(id, name);
  return new Map(stashes.map(({ id }) => [id, signs.of(id)]));
}

/** Short names of the store, kept in the process. */
export class ShortNames {
  private readonly signs = new Signs();
  private readonly watch: NameWatch;

  constructor(private readonly db: Database.Database) {
    this.watch = new NameWatch(db, this.signs);
  }

  /** `''` for an unknown stash. */
  get(id: string): string {
    this.watch.update();
    return this.signs.of(id);
  }

  /** After a write or a delete by this process. */
  wrote(id: string): void {
    const name = this.db.prepare('SELECT name FROM stashes WHERE id = ?').pluck().get(id);
    this.watch.note(id, (name as string | undefined) ?? null);
  }

  /** After an import. */
  clear(): void {
    this.watch.expire();
  }
}
