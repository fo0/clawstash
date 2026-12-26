import type Database from 'better-sqlite3';
import type { Stash } from '../db-types';
import { Mentions } from './mentions';
import { cut } from './rules/caps';
import { firstSentence } from './rules/sentence';
import { digest, RULES } from './rules/text';

/** Words kept per stash: those that tell it best from the others. */
const STASH_WORDS = 100;
/**
 * A word in more stashes says little, and every tie with it would be looked at:
 * in a large store where all texts are alike that took longer than a slice may.
 */
const MAX_WORD_STASHES = 500;
const MAX_ADDRESS = 120;
/** Bounds the memory of a pass over a large store. */
const MAX_KNOWN_USES = 100_000;

const FROM_STASHES = 'SELECT s.id FROM stashes s LEFT JOIN stash_index i ON i.stash_id = s.id';
/** Rows of newer rules stay: two versions of the server may share the file. */
const STALE = 'i.n IS NULL OR i.version <> s.version OR i.rules < @rules';
const TOTAL = '(SELECT COUNT(*) FROM stashes)';

/**
 * What the ties of a stash are read from (`stash_index`, `stash_terms`). Each
 * term has a kind: `w` word, `t` tag, `n` word of the name, `h` head of the
 * name, `f` full name, `a` address, `s` series (its weight is the date), `m`
 * another stash that is named (`Mentions`), `c` column of a table (`FactStore`).
 *
 * Derived: may be emptied and rebuilt anytime.
 */
export class IndexStore {
  private readonly mentions: Mentions;

  constructor(private readonly db: Database.Database) {
    this.mentions = new Mentions(db);
  }

  /**
   * Replaces the rows of one stash. The caller holds the transaction. `uses`
   * keeps how many stashes have a word, for someone who writes many at once.
   */
  write(stash: Stash, uses = new Map<string, number>()): void {
    const { head, series, nameWords, tags, terms, addresses, text } = digest(stash);
    // First of all a write: it waits for its turn, while one after a read fails
    // when another process has written in between.
    const n = this.putRow(stash, head);
    const oldName = this.db
      .prepare("SELECT term FROM stash_terms WHERE n = ? AND kind = 'f'")
      .pluck()
      .get(n);
    this.db.prepare("DELETE FROM stash_terms WHERE n = ? AND kind NOT IN ('c', 'm')").run(n);

    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO stash_terms (n, kind, term, weight) VALUES (?, ?, ?, ?)',
    );
    const put = (kind: string, term: string, weight = 1) => insert.run(n, kind, term, weight);
    put('f', stash.name);
    put('h', head);
    if (series) put('s', series.key, series.date);
    for (const word of nameWords) put('n', word);
    for (const tag of tags) put('t', tag);
    for (const address of addresses) put('a', cut(address, MAX_ADDRESS));
    for (const [word, weight] of this.weigh(terms, uses)) put('w', word, weight);

    this.mentions.write(n, stash, text);
    if (oldName !== stash.name) this.mentions.searchAgain(stash);
  }

  /** The part of the first `write` that takes longer the more stashes there are. False when done. */
  readNames(): boolean {
    return this.mentions.readNames();
  }

  /** Stashes whose row is missing, of another version or of older rules. */
  stale(): string[] {
    return this.db
      .prepare(`${FROM_STASHES} WHERE ${STALE} ORDER BY s.rowid`)
      .pluck()
      .all({ rules: RULES }) as string[];
  }

  isStale(id: string): boolean {
    return this.exists(`${FROM_STASHES} WHERE s.id = @id AND (${STALE})`, { id, rules: RULES });
  }

  /** Indexed stashes whose ties were never computed from this index. */
  untied(): string[] {
    return this.idsWhere('tied_n = 0', {});
  }

  isUntied(id: string): boolean {
    return this.exists('SELECT 1 FROM stash_index WHERE stash_id = @id AND tied_n = 0', { id });
  }

  /**
   * Stashes whose ties were computed when the store had two thirds of its size
   * or less, or twice as much: other words are rare now.
   */
  outgrown(): string[] {
    return this.idsWhere(
      `tied_n > 0 AND (tied_n * 3 <= ${TOTAL} * 2 OR tied_n >= ${TOTAL} * 2)`,
      {},
    );
  }

  writtenBefore(date: string): string[] {
    return this.idsWhere('indexed_at < @date', { date });
  }

  isWrittenBefore(id: string, date: string): boolean {
    return this.exists('SELECT 1 FROM stash_index WHERE stash_id = @id AND indexed_at < @date', {
      id,
      date,
    });
  }

  /** Whether a stash was written or deleted after the ties of all were computed. */
  isWrittenSince(date: string): boolean {
    return this.exists(`SELECT 1 FROM stash_index WHERE indexed_at > @date OR tied_n <> ${TOTAL}`, {
      date,
    });
  }

  /** Empties everything derived: index, terms, ties and facts. */
  clear(): void {
    this.db.exec('DELETE FROM stash_facts; DELETE FROM stash_ties; DELETE FROM stash_index;');
    this.mentions.clear();
  }

  private idsWhere(condition: string, params: Record<string, string>): string[] {
    return this.db
      .prepare(`SELECT stash_id FROM stash_index WHERE ${condition} ORDER BY n`)
      .pluck()
      .all(params) as string[];
  }

  private exists(sql: string, params: Record<string, string | number>): boolean {
    return this.db.prepare(sql).get(params) !== undefined;
  }

  /** The number of the row stays the same as long as the stash exists. */
  private putRow(stash: Stash, head: string): number {
    return this.db
      .prepare(
        `INSERT INTO stash_index (stash_id, version, rules, head, sentence, indexed_at)
         VALUES (@id, @version, @rules, @head, @sentence, @now)
         ON CONFLICT (stash_id) DO UPDATE SET version = excluded.version, rules = excluded.rules,
           head = excluded.head, sentence = excluded.sentence, indexed_at = excluded.indexed_at,
           tied_n = 0
         RETURNING n`,
      )
      .pluck()
      .get({
        id: stash.id,
        version: stash.version,
        rules: RULES,
        head,
        sentence: firstSentence(stash.files, stash.description),
        now: new Date().toISOString(),
      }) as number;
  }

  /**
   * The words that tell a stash from the others: often in it, seldom elsewhere.
   * The squares of their weights add up to 1, so the products of the words two
   * stashes share add up to how alike they are. A word that no other stash has
   * is left out, but in a short text it counts for the 1: two stashes with one
   * word in common and else their own are not alike.
   */
  private weigh(
    terms: readonly [word: string, count: number][],
    uses: Map<string, number>,
  ): [string, number][] {
    const total = this.db.prepare(`SELECT ${TOTAL}`).pluck().get() as number;
    const countUses = this.db
      .prepare(
        `SELECT COUNT(*) FROM (SELECT 1 FROM stashes_fts WHERE stashes_fts MATCH ?
           LIMIT ${MAX_WORD_STASHES + 1})`,
      )
      .pluck();
    if (uses.size > MAX_KNOWN_USES) uses.clear();
    const words: { word: string; weight: number; isShared: boolean }[] = [];
    for (const [word, count] of terms) {
      const stashes = uses.get(word) ?? (countUses.get(`"${word}"`) as number);
      uses.set(word, stashes);
      if (stashes > MAX_WORD_STASHES) continue;
      const rarity = Math.log(Math.max(total / Math.max(stashes, 1), 1.0001));
      words.push({ word, weight: (1 + Math.log(count)) * rarity, isShared: stashes > 1 });
    }
    const best = words
      .sort((a, b) => Number(b.isShared) - Number(a.isShared) || b.weight - a.weight)
      .slice(0, STASH_WORDS);
    const length = Math.hypot(...best.map(({ weight }) => weight));
    return best
      .filter(({ isShared }) => isShared)
      .map(({ word, weight }) => [word, round(weight / length, 4)]);
  }
}

export function round(value: number, digits: number): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}
