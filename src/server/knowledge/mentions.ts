import type Database from 'better-sqlite3';
import type { Stash } from '../db-types';
import { MIN_LENGTH, NameIndex, wordsOf } from './name-index';
import { splitName } from './rules/names';
import { digest } from './rules/text';
import { readForRules } from './stash-reader';

/** What it counts for a tie when a text holds a name, or only its head. */
export const NAMED = { full: 0.6, head: 0.3 } as const;

/** Texts read again because a name is new to them. */
const MAX_TEXTS = 60;
/** Characters of files read again for one new name; it happens inside the write. */
const MAX_TEXT = 1_000_000;
/** A head found in more other texts than this is a common thing, not the stash. */
const MAX_HEAD_USES = 4;

/**
 * Which stashes name which others in their text (`stash_terms`, kind `m`: the
 * term is the ID of the stash that is named, the weight one of `NAMED`).
 *
 * A text is searched for the names of all stashes when it is indexed. When a
 * name is new, the texts indexed before are looked up and searched again. Both
 * ways end in the same rows, so ties do not depend on which stash came first, as
 * far as the limits above reach.
 */
export class Mentions {
  private names = new NameIndex();
  private version: unknown = null;

  constructor(private readonly db: Database.Database) {}

  /** Replaces what the stash in row `n` of `stash_index` names in its text. */
  write(n: number, stash: Pick<Stash, 'id' | 'name'>, text: string): void {
    if (!this.areNamesCurrent(stash.id)) this.readNames();
    this.names.set(stash.id, stash.name);
    this.replaceRows(n, stash.id, text);
  }

  /** After a new name: what the texts indexed before the last update say of it. */
  searchAgain({ id, name, updated_at }: Pick<Stash, 'id' | 'name' | 'updated_at'>): void {
    this.db
      .prepare(
        `DELETE FROM stash_terms WHERE kind = 'm' AND term = ?
           AND n IN (SELECT n FROM stash_index WHERE indexed_at <= ?)`,
      )
      .run(id, updated_at);
    const older = this.db
      .prepare('SELECT n FROM stash_index WHERE stash_id = ? AND indexed_at <= ?')
      .pluck();
    let left = MAX_TEXT;
    for (const other of this.textsWith(id, name)) {
      if (left <= 0) return;
      const n = older.get(other, updated_at) as number | undefined;
      const stash = n === undefined ? null : readForRules(this.db, other);
      if (!stash) continue;
      this.replaceRows(n!, other, digest(stash).text);
      for (const file of stash.files) left -= file.content.length;
    }
  }

  /** Forgets the names read so far. */
  clear(): void {
    this.names = new NameIndex();
    this.version = null;
  }

  private replaceRows(n: number, id: string, text: string): void {
    this.db.prepare("DELETE FROM stash_terms WHERE n = ? AND kind = 'm'").run(n);
    const insert = this.db.prepare(
      "INSERT INTO stash_terms (n, kind, term, weight) VALUES (?, 'm', ?, ?)",
    );
    for (const [other, by] of this.names.namedIn(text)) {
      if (other !== id) insert.run(n, other, NAMED[by]);
    }
  }

  /** Stashes whose text may hold the name, or its head where that can count. */
  private textsWith(id: string, name: string): Set<string> {
    const [head] = splitName(name);
    // `NameIndex` finds no shorter ones either.
    const isName = name.length >= MIN_LENGTH && wordsOf(name).length > 1;
    const isHead = head.length >= MIN_LENGTH;
    const rare = isHead ? textsSaying(this.db, head, id, MAX_HEAD_USES + 1) : [];
    return new Set([
      ...(isName ? textsSaying(this.db, name, id, MAX_TEXTS) : []),
      ...(isHead ? textsSaying(this.db, `stash ${head}`, id, MAX_TEXTS) : []),
      ...(rare.length <= MAX_HEAD_USES ? rare : []),
    ]);
  }

  /**
   * Whether the names read so far are those of all other stashes. Names go
   * without a word to this class by a delete, which shows in their number, and
   * change by another process on the same file, which shows in `data_version`.
   */
  private areNamesCurrent(written: string): boolean {
    const total = this.db.prepare('SELECT COUNT(*) FROM stashes').pluck().get();
    const known = this.names.size + (this.names.has(written) ? 0 : 1);
    return known === total && this.version === this.dataVersion();
  }

  private readNames(): void {
    this.names = new NameIndex();
    for (const row of this.db.prepare('SELECT id, name FROM stashes').iterate()) {
      const { id, name } = row as { id: string; name: string };
      this.names.set(id, name);
    }
    this.version = this.dataVersion();
  }

  private dataVersion(): unknown {
    return this.db.prepare('PRAGMA data_version').pluck().get();
  }
}

/** Whether the head of a name is rare enough in other texts to mean the stash. */
export function isRareHead(db: Database.Database, id: string, head: string): boolean {
  return textsSaying(db, head, id, MAX_HEAD_USES + 1).length <= MAX_HEAD_USES;
}

/** Other stashes with this phrase in description or files, up to `limit`. */
function textsSaying(db: Database.Database, phrase: string, id: string, limit: number): string[] {
  // Without the signs that mean something to FTS5; it splits words there anyway.
  const words = phrase.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ');
  const match = `{description file_content} : "${words}"`;
  const ids = db
    .prepare('SELECT stash_id FROM stashes_fts WHERE stashes_fts MATCH ? LIMIT ?')
    .pluck()
    .all(match, limit + 1) as string[];
  return ids.filter((other) => other !== id).slice(0, limit);
}
