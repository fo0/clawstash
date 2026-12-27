import type Database from 'better-sqlite3';
import type { LinkKind, Tie } from '../../knowledge-types';
import type { StashCards } from './cards';
import { round } from './index-store';
import { defaultSince } from './seen';
import { hasOnlyLikeness, readSigns, weightOf, type Signs } from './tie-signs';

/** A weaker tie is chance. */
const MIN_WEIGHT = 0.2;
/** Ties kept for a stash; one beyond is kept while it is among these for the other stash. */
const KEPT_TIES = 24;
/** A tie is shown when it is among this many strongest of either stash. */
const SHOWN_TIES = 5;
/** Shared words that say what two stashes are both on. */
const SHARED_WORDS = 2;
/** A word in more stashes than this, or than this share of all, says nothing. */
const COMMON_WORD = { stashes: 8, share: 0.15 };

/** Why another stash belongs to this one, seen from this one. */
type Reason = 'older' | 'newer' | 'names' | 'named_by' | 'on' | 'tag' | 'text';

/** Seen from the stash whose ties are computed. */
interface Found {
  n: number;
  id: string;
  weight: number;
  signs: Signs;
}

/** What a shown tie says by itself, without the stash at its other end. */
export type TieLine = Pick<Tie, 'id' | 'why' | 'weight' | 'by'>;

interface ShownRow extends Omit<TieLine, 'id'> {
  id: string;
  other: string;
}

/**
 * Ties between stashes read from their text (`stash_ties`, a row for each end),
 * with the links of agents joined on top when reading.
 */
export class TieStore {
  constructor(
    protected readonly db: Database.Database,
    protected readonly cards: StashCards,
  ) {}

  /** Recomputes every tie of an indexed stash. The caller holds the transaction. */
  compute(id: string): void {
    this.db.prepare('DELETE FROM stash_ties WHERE stash_id = ? OR other_id = ?').run(id, id);
    const n = this.db.prepare('SELECT n FROM stash_index WHERE stash_id = ?').pluck().get(id) as
      number | undefined;
    if (n === undefined) return;

    const ties = this.kept(id, this.found(n, id));
    const alike = ties.filter(({ signs }) => hasOnlyLikeness(signs)).map((tie) => tie.n);
    const words = this.sharedWords(n, alike);
    const insert = this.db.prepare(
      'INSERT INTO stash_ties (stash_id, other_id, weight, reason, word) VALUES (?, ?, ?, ?, ?)',
    );
    for (const tie of ties) {
      const { reason, back, word } = reasonsOf(tie.signs, words.get(tie.n) ?? []);
      insert.run(id, tie.id, tie.weight, reason, word);
      insert.run(tie.id, id, tie.weight, back, word);
    }
    this.db
      .prepare('UPDATE stash_index SET tied_n = (SELECT COUNT(*) FROM stashes) WHERE n = ?')
      .run(n);
  }

  /** The ties shown for a stash, strongest first; `limit` is the only cut. */
  shown(id: string, limit: number): Tie[] {
    return (this.shownFor([id]).get(id) ?? []).slice(0, limit);
  }

  /**
   * The same for several stashes in one set of queries, uncut: links of agents,
   * then ties by weight, and ended stashes behind the others. Two stashes show
   * each other or neither does. `known` saves looking for the lines again.
   */
  shownFor(ids: readonly string[], known?: ReadonlyMap<string, TieLine[]>): Map<string, Tie[]> {
    const found = known ?? this.linesFor(ids);
    const lines = [...new Set(ids)].flatMap((id): [string, TieLine[]][] => {
      const ties = found.get(id);
      return ties?.length ? [[id, ties]] : [];
    });
    const others = new Set(lines.flatMap(([, ties]) => ties.map(({ id }) => id)));
    const cards = this.cards.read([...others]);
    const since = defaultSince(this.db);
    const shown = new Map<string, Tie[]>();
    for (const [id, ties] of lines) {
      const list = ties.flatMap(({ id: other, why, weight, by }): Tie[] => {
        const card = cards.get(other);
        if (!card) return [];
        const { name, sign, state, ended, changed_at: updated } = card;
        const changed = updated > since;
        return [{ id: other, name, sign, why, weight, by, ended, state, updated, changed }];
      });
      shown.set(id, [...list.filter((tie) => !tie.ended), ...list.filter((tie) => tie.ended)]);
    }
    return shown;
  }

  /**
   * The same ties without what the other stash says of itself, and the ended ones
   * among the others: with many ties to a stash, most of the time goes into that.
   */
  linesFor(ids: readonly string[]): Map<string, TieLine[]> {
    const lines = new Map<string, Map<string, TieLine>>();
    for (const { id, other, why, weight, by } of [...this.linkRows(ids), ...this.tieRows(ids)]) {
      const ties = lines.get(id) ?? new Map<string, TieLine>();
      lines.set(id, ties);
      if (!ties.has(other)) ties.set(other, { id: other, why, weight: Math.min(1, weight), by });
    }
    return new Map([...lines].map(([id, ties]) => [id, [...ties.values()]]));
  }

  /** Weight of all ties of each stash together, links of agents included, shown or not. */
  sums(): Map<string, number> {
    const sums = new Map(
      this.db
        .prepare('SELECT stash_id, SUM(weight) FROM stash_ties GROUP BY stash_id')
        .raw()
        .all() as [string, number][],
    );
    const links = this.db.prepare('SELECT stash_id, target_id FROM stash_links').raw().all();
    for (const id of (links as [string, string][]).flat()) sums.set(id, (sums.get(id) ?? 0) + 1);
    return sums;
  }

  /** Links of agents in both directions; of two between the same stashes the stronger word first. */
  private linkRows(ids: readonly string[]): ShownRow[] {
    const rows = this.db
      .prepare(
        `WITH asked AS (SELECT value AS id FROM json_each(?))
         SELECT * FROM (
           SELECT stash_id AS id, target_id AS other, kind, 0 AS back, created_at
           FROM stash_links WHERE stash_id IN asked
           UNION ALL
           SELECT target_id, stash_id, kind, 1, created_at
           FROM stash_links WHERE target_id IN asked)
         ORDER BY kind = 'replaces' DESC, kind = 'part_of' DESC, back, created_at, other`,
      )
      .all(JSON.stringify(ids)) as { id: string; other: string; kind: LinkKind; back: 0 | 1 }[];
    return rows.map(({ id, other, kind, back }) => ({
      ...{ id, other, why: LINK_WHY[kind][back] },
      ...{ weight: 1, by: 'agent' as const },
    }));
  }

  private tieRows(ids: readonly string[]): ShownRow[] {
    const stronger = (end: string, other: string) =>
      `(SELECT COUNT(*) FROM (SELECT 1 FROM stash_ties s WHERE s.stash_id = t.${end}
          AND (s.weight > t.weight OR (s.weight = t.weight AND s.other_id < t.${other}))
          LIMIT ${SHOWN_TIES}))`;
    const rows = this.db
      .prepare(
        `SELECT t.stash_id AS id, t.other_id AS other, t.weight, t.reason, t.word
         FROM stash_ties t WHERE t.stash_id IN (SELECT value FROM json_each(?))
           AND (${stronger('stash_id', 'other_id')} < ${SHOWN_TIES}
             OR ${stronger('other_id', 'stash_id')} < ${SHOWN_TIES})
         ORDER BY t.weight DESC, t.other_id`,
      )
      .all(JSON.stringify(ids)) as (Omit<ShownRow, 'why' | 'by'> & {
      reason: Reason;
      word: string;
    })[];
    return rows.map(({ reason, word, ...row }) => ({
      ...row,
      why: TIE_WHY[reason](word),
      by: 'text',
    }));
  }

  /** Every stash with enough signs, strongest first. */
  private found(n: number, id: string): Found[] {
    const signs = readSigns(this.db, n, id);
    const weights = new Map(
      [...signs]
        .map(([other, found]): [number, number] => [other, weightOf(found)])
        .filter(([, weight]) => weight >= MIN_WEIGHT),
    );
    const rows = this.db
      .prepare(
        'SELECT n, stash_id AS id FROM stash_index WHERE n IN (SELECT value FROM json_each(?))',
      )
      .all(JSON.stringify([...weights.keys()])) as { n: number; id: string }[];
    return rows
      .map((row) => ({ ...row, weight: round(weights.get(row.n)!, 3), signs: signs.get(row.n)! }))
      .sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1));
  }

  /**
   * The strongest ties of the stash, and those beyond that are among the
   * strongest of the other one. So a stash many others hang on keeps them all
   * when it is written, and no tie depends on which end was computed last.
   */
  private kept(id: string, found: Found[]): Found[] {
    const beyond = found.slice(KEPT_TIES);
    if (beyond.length === 0) return found;
    const strong = new Set(
      this.db
        .prepare(
          `SELECT b.value ->> 'id' FROM json_each(@beyond) b
           WHERE (SELECT COUNT(*) FROM (SELECT 1 FROM stash_ties t
             WHERE t.stash_id = b.value ->> 'id' AND (t.weight > b.value ->> 'weight'
               OR (t.weight = b.value ->> 'weight' AND t.other_id < @id))
             LIMIT ${KEPT_TIES})) < ${KEPT_TIES}`,
        )
        .pluck()
        .all({
          id,
          beyond: JSON.stringify(beyond.map((tie) => ({ id: tie.id, weight: tie.weight }))),
        }),
    );
    return [...found.slice(0, KEPT_TIES), ...beyond.filter((tie) => strong.has(tie.id))];
  }

  /**
   * For each of `others`, the words that count most for both and name a subject:
   * a tag or a word of a name somewhere, and not in too many stashes.
   */
  private sharedWords(n: number, others: readonly number[]): Map<number, string[]> {
    const rows = this.db
      .prepare(
        `SELECT other.n, own.term AS word FROM stash_terms own
         JOIN stash_terms other ON other.kind = 'w' AND other.term = own.term
           AND other.n IN (SELECT value FROM json_each(@others))
         WHERE own.n = @n AND own.kind = 'w' AND EXISTS (SELECT 1 FROM stash_terms named
           WHERE named.kind IN ('t', 'n') AND named.term = own.term)
         ORDER BY own.weight * other.weight DESC, own.term`,
      )
      .all({ n, others: JSON.stringify(others) }) as { n: number; word: string }[];
    const isCommon = this.commonWords();
    const words = new Map<number, string[]>();
    for (const { n: other, word } of rows) {
      const list = words.get(other) ?? [];
      if (list.length >= SHARED_WORDS || isCommon(word)) continue;
      words.set(other, [...list, word]);
    }
    return words;
  }

  private commonWords(): (word: string) => boolean {
    const total = this.db.prepare('SELECT COUNT(*) FROM stashes').pluck().get() as number;
    const most = Math.floor(Math.max(COMMON_WORD.stashes, total * COMMON_WORD.share));
    const uses = this.db
      .prepare('SELECT COUNT(*) FROM (SELECT 1 FROM stashes_fts WHERE stashes_fts MATCH ? LIMIT ?)')
      .pluck();
    const known = new Map<string, boolean>();
    return (word) => {
      let common = known.get(word);
      if (common === undefined) {
        common = (uses.get(`"${word}"`, most + 1) as number) > most;
        known.set(word, common);
      }
      return common;
    };
  }
}

const LINK_WHY: Record<LinkKind, [own: string, back: string]> = {
  part_of: ['part of', 'has as part'],
  see: ['see', 'refers here'],
  replaces: ['replaces', 'replaced by'],
};

const TIE_WHY: Record<Reason, (word: string) => string> = {
  older: () => 'older in the series',
  newer: () => 'newer in the series',
  names: () => 'named here',
  named_by: () => 'names this one',
  on: (word) => `both on ${word}`,
  tag: (word) => `both tagged ${word}`,
  text: () => 'similar text',
};

/** The first reason that applies, from this end and from the other one. */
function reasonsOf(
  { series, names, namedBy, subject, address, tag }: Signs,
  words: readonly string[],
): { reason: Reason; back: Reason; word: string } {
  if (series) return { reason: series, back: series === 'older' ? 'newer' : 'older', word: '' };
  if (names || namedBy) {
    return { reason: names ? 'names' : 'named_by', back: namedBy ? 'names' : 'named_by', word: '' };
  }
  const word = subject?.word ?? address?.word ?? words.join(', ');
  if (word) return { reason: 'on', back: 'on', word };
  if (tag) return { reason: 'tag', back: 'tag', word: tag.word };
  return { reason: 'text', back: 'text', word: '' };
}
