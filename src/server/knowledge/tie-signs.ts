import type Database from 'better-sqlite3';
import { isRareHead, NAMED } from './mentions';
import { splitName } from './rules/names';

/** What ties two stashes, and how much each sign counts. */
const SERIES = 0.6;
/** Neighbours in a series by date, on each side. */
const SERIES_REACH = 3;
/**
 * A word in few names that is also a tag, between texts that are alike. It
 * counts less the more names have it.
 */
const SUBJECT = { most: 0.3, share: 0.45, maxNames: 8, maxTags: 10 };
const TAG = { weight: 0.12, maxStashes: 4 };
const ADDRESS = { weight: 0.08, maxStashes: 3 };
/** Texts less alike than this share a word by chance. */
const MIN_ALIKE = 0.08;

/** A sign two stashes share; of several, the strongest one counts. */
interface Shared {
  weight: number;
  word: string;
  stashes: number;
}

/** All signs that tie one other stash to this one. */
export interface Signs {
  series?: 'older' | 'newer';
  names?: number;
  namedBy?: number;
  subject?: Shared;
  tag?: Shared;
  address?: Shared;
  alike?: number;
}

export function weightOf(signs: Signs): number {
  return (
    (signs.series ? SERIES : 0) +
    Math.max(signs.names ?? 0, signs.namedBy ?? 0) +
    (signs.subject?.weight ?? 0) +
    (signs.tag?.weight ?? 0) +
    (signs.address?.weight ?? 0) +
    (signs.alike ?? 0)
  );
}

/** Neither a series, a name nor a thing in common, only tags and words. */
export function hasOnlyLikeness({ series, names, namedBy, subject, address }: Signs): boolean {
  return !series && !names && !namedBy && !subject && !address;
}

/**
 * What ties the stash in row `n` of `stash_index` to others, by their row. Read
 * from `stash_terms` alone, and the same from both ends.
 */
export function readSigns(db: Database.Database, n: number, id: string): Map<number, Signs> {
  return new SignReader(db, n, id).found;
}

class SignReader {
  readonly found = new Map<number, Signs>();
  /** Runs some twenty times for one stash: compiled each time it took longer than the query. */
  private readonly withTerm: Database.Statement;

  constructor(
    private readonly db: Database.Database,
    private readonly n: number,
    private readonly id: string,
  ) {
    this.withTerm = db.prepare('SELECT n FROM stash_terms WHERE kind = ? AND term = ? LIMIT ?');
    this.readNames();
    this.readSeries();
    this.readShared();
    this.readWords();
    // Two names may share a word by chance, as two kinds of gateway do.
    for (const signs of this.found.values()) if (!signs.alike) delete signs.subject;
  }

  private at(n: number): Signs {
    let signs = this.found.get(n);
    if (!signs) this.found.set(n, (signs = {}));
    return signs;
  }

  private readNames(): void {
    const named = this.db
      .prepare(
        `SELECT i.n, i.stash_id AS id, t.weight FROM stash_terms t JOIN stash_index i ON i.stash_id = t.term
         WHERE t.n = ? AND t.kind = 'm'`,
      )
      .all(this.n) as { n: number; id: string; weight: number }[];
    for (const { n, id, weight } of named) {
      if (weight >= NAMED.full || this.isKnownByHead(n, id)) this.at(n).names = weight;
    }
    const naming = this.db
      .prepare("SELECT n, weight FROM stash_terms WHERE kind = 'm' AND term = ?")
      .all(this.id) as { n: number; weight: number }[];
    const byHead = naming.some(({ weight }) => weight < NAMED.full);
    const isKnown = byHead && this.isKnownByHead(this.n, this.id);
    for (const { n, weight } of naming) {
      if (weight >= NAMED.full || isKnown) this.at(n).namedBy = weight;
    }
  }

  /** Whether the head of a name alone means the stash: a name of its own, not a common thing. */
  private isKnownByHead(n: number, id: string): boolean {
    const row = this.db
      .prepare(
        `SELECT s.name, i.head,
           EXISTS (SELECT 1 FROM stash_terms t WHERE t.kind = 't' AND t.term = i.head AND t.n = i.n) AS isTag
         FROM stash_index i JOIN stashes s ON s.id = i.stash_id WHERE i.n = ?`,
      )
      .get(n) as { name: string; head: string; isTag: number };
    return (
      (/[\s-]/.test(row.head) || row.isTag === 1) &&
      this.stashesWith('h', row.head, 1).length === 1 &&
      isRareHead(this.db, id, splitName(row.name)[0])
    );
  }

  private readSeries(): void {
    const own = this.db
      .prepare("SELECT term, weight FROM stash_terms WHERE n = ? AND kind = 's'")
      .get(this.n) as { term: string; weight: number } | undefined;
    if (!own) return;
    const next = (compare: '<' | '>', order: 'ASC' | 'DESC') =>
      this.db
        .prepare(
          `SELECT n FROM stash_terms
           WHERE kind = 's' AND term = ? AND (weight, n) ${compare} (?, ?)
           ORDER BY weight ${order}, n ${order} LIMIT ${SERIES_REACH}`,
        )
        .pluck()
        .all(own.term, own.weight, this.n) as number[];
    for (const n of next('<', 'DESC')) this.at(n).series = 'older';
    for (const n of next('>', 'ASC')) this.at(n).series = 'newer';
  }

  private readShared(): void {
    for (const word of this.terms('n')) {
      const stashes = this.stashesWith('n', word, SUBJECT.maxNames);
      if (stashes.length < 2) continue;
      const tagged = this.stashesWith('t', word, SUBJECT.maxTags).length;
      if (tagged === 0) continue;
      const weight = Math.min(SUBJECT.most, SUBJECT.share / Math.sqrt(stashes.length));
      this.share('subject', weight, word, stashes);
    }
    for (const tag of this.terms('t')) {
      this.share('tag', TAG.weight, tag, this.stashesWith('t', tag, TAG.maxStashes));
    }
    for (const address of this.terms('a')) {
      const stashes = this.stashesWith('a', address, ADDRESS.maxStashes);
      this.share('address', ADDRESS.weight, address, stashes);
    }
  }

  private share(
    kind: 'subject' | 'tag' | 'address',
    weight: number,
    word: string,
    stashes: readonly number[],
  ): void {
    const shared = { weight, word, stashes: stashes.length };
    for (const n of stashes) {
      if (n === this.n) continue;
      const signs = this.at(n);
      const other = signs[kind];
      if (!other || isBetter(shared, other)) signs[kind] = shared;
    }
  }

  private readWords(): void {
    const rows = this.db
      .prepare(
        `SELECT other.n, SUM(own.weight * other.weight) AS alike
         FROM stash_terms own CROSS JOIN stash_terms other
           ON other.kind = 'w' AND other.term = own.term AND other.n <> own.n
         WHERE own.n = ? AND own.kind = 'w'
         GROUP BY other.n HAVING alike >= ?`,
      )
      .all(this.n, MIN_ALIKE) as { n: number; alike: number }[];
    for (const { n, alike } of rows) this.at(n).alike = alike;
  }

  private terms(kind: string): string[] {
    return this.db
      .prepare('SELECT term FROM stash_terms WHERE n = ? AND kind = ?')
      .pluck()
      .all(this.n, kind) as string[];
  }

  /** The stashes with a term, this one among them; none when there are more than `max`. */
  private stashesWith(kind: string, term: string, max: number): number[] {
    const stashes = this.withTerm.pluck().all(kind, term, max + 1) as number[];
    return stashes.length > max ? [] : stashes;
  }
}

/**
 * The same sign from both ends: the rarer one, and of two alike a name before a
 * number before a path.
 */
function isBetter(a: Shared, b: Shared): boolean {
  if (a.weight !== b.weight) return a.weight > b.weight;
  if (a.stashes !== b.stashes) return a.stashes < b.stashes;
  return a.word > b.word;
}
