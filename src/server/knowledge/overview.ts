import type { MapLine, MapSign, Overview } from '../../knowledge-types';
import { endedSql } from './ended';
import type { Knowledge } from './index';
import { LINE_WEIGHT } from './map-rank';
import { hasTies, type MainRow } from './map-store';

/** Changed stashes listed; `changed_total` counts all. */
const MAX_CHANGED = 60;
/** Stashes named under a sign. */
const MAX_LEAVES = 5;
/** Stashes named that hang on no main stash: more than their strip shows on a wide screen. */
const MAX_LOOSE = 60;
const MAX_TAGS = 20;

/**
 * The answer behind the map and `get_overview`.
 *
 * Every running stash is in it exactly once: as a main stash, among its
 * `leaves` or in its `more`, among the `loose` ones or in their `more`. Ended
 * ones count in `ended`, for the store and below the main stash they hang on.
 *
 * Until most stashes have their ties only totals, changes and tags are filled.
 */
export function buildOverview(knowledge: Knowledge, since: string): Overview {
  // One transaction, so that a write of another process cannot fall between two counts.
  return knowledge.db.transaction((): Overview => {
    const as_of = new Date().toISOString();
    const { db, map, changes } = knowledge;
    const running = runningIds(knowledge);
    const total = db.prepare('SELECT COUNT(*) FROM stashes').pluck().get() as number;
    const changed = changes.since(since, MAX_CHANGED);
    const answer = {
      as_of,
      since,
      total,
      ended: total - running.length,
      changed: changed.items,
      changed_total: changed.total,
      tags: topTags(knowledge),
    };
    // Stashes but no main stash: the map has not been laid out yet.
    if (!hasTies(db) || (running.length > 0 && !map.isLaidOut())) {
      return { ready: false, ...answer, mains: [], lines: [], loose: { items: [], more: 0 } };
    }

    const mains = map.mains();
    const { signs, homes } = signsOf(knowledge, mains);
    const placed = new Set(mains.map(({ id }) => id));
    const loose = running.filter((id) => !placed.has(id) && !homes.has(id));
    const named = knowledge.cards.read(loose.slice(0, MAX_LOOSE));
    return {
      ready: true,
      ...answer,
      // An agent may say "part of" a stash that is no sign; here the sign counts.
      changed: changed.items.map((stash) => ({ ...stash, main: homes.get(stash.id) ?? null })),
      mains: signs,
      lines: linesOf(mains),
      loose: {
        items: loose.slice(0, MAX_LOOSE).flatMap((id) => {
          const card = named.get(id);
          return card ? [{ id, sign: card.sign, name: card.name }] : [];
        }),
        more: Math.max(0, loose.length - MAX_LOOSE),
      },
    };
  })();
}

/** Main stashes as signs, and the main stash of every stash that hangs on one. */
function signsOf(
  { map, cards }: Knowledge,
  mains: readonly MainRow[],
): { signs: MapSign[]; homes: Map<string, string> } {
  const known = cards.read(mains.map(({ id }) => id));
  const homes = new Map<string, string>();
  const leaves = map.leaves(mains);
  const signs = mains.map(({ id, cell, size }): MapSign => {
    const { name, sign, state, state_by, changed_at: updated } = known.get(id)!;
    const hanging = leaves.get(id) ?? [];
    for (const leaf of hanging) homes.set(leaf.id, id);
    const running = hanging.filter((leaf) => !leaf.ended);
    return {
      ...{ id, name, sign, cell, size, state, state_by, updated },
      leaves: running
        .slice(0, MAX_LEAVES)
        .map((leaf) => ({ id: leaf.id, sign: leaf.sign, name: leaf.name, why: leaf.why })),
      more: Math.max(0, running.length - MAX_LEAVES),
      ended: hanging.length - running.length,
    };
  });
  return { signs, homes };
}

/** Each pair of main stashes once, strongest first. */
function linesOf(mains: readonly MainRow[]): MapLine[] {
  const seen = new Map<string, MainRow>();
  const lines: MapLine[] = [];
  for (const main of mains) {
    for (const tie of main.ties) {
      const back = seen.get(tie.id)?.ties.find(({ id }) => id === main.id);
      if (!back || tie.weight < LINE_WEIGHT) continue;
      lines.push({ a: tie.id, b: main.id, weight: tie.weight, why: back.why, why_back: tie.why });
    }
    seen.set(main.id, main);
  }
  return lines.sort((a, b) => b.weight - a.weight);
}

/** Newest change first, so what changed leads the stashes on their own. */
function runningIds({ db }: Knowledge): string[] {
  return db
    .prepare(
      `SELECT s.id FROM stashes s WHERE NOT ${endedSql('s')}
       ORDER BY COALESCE(
         (SELECT MAX(f.updated_at) FROM stash_files f WHERE f.stash_id = s.id), s.created_at
       ) DESC, s.id`,
    )
    .pluck()
    .all() as string[];
}

/** Of stashes that are not archived, as in the list of tags. */
function topTags({ db }: Knowledge): Overview['tags'] {
  return db
    .prepare(
      `SELECT t.value AS tag, COUNT(DISTINCT s.id) AS count
       FROM stashes s, json_each(CASE WHEN json_valid(s.tags) THEN s.tags ELSE '[]' END) t
       WHERE s.archived = 0 AND t.type = 'text'
       GROUP BY t.value ORDER BY count DESC, tag LIMIT ?`,
    )
    .all(MAX_TAGS) as Overview['tags'];
}
