import type {
  ChangedStash,
  MapLevel,
  MapLevels,
  MapLine,
  MapSign,
  Overview,
} from '../../knowledge-types';
import type { MapTime } from '../../map-days';
import type { SearchHits } from '../db-types';
import type { StashCard } from './cards';
import { changedAtSql } from './changed-at';
import { endedSql } from './ended';
import type { Knowledge } from './index';
import { LINE_WEIGHT } from './map-rank';
import type { MainRow } from './map-store';
import type { Running } from './map-times';
import type { Hits } from './map-window';

/** Changed stashes listed; `changed_total` counts all. */
const MAX_CHANGED = 60;
/** Stashes named under a sign. */
const MAX_LEAVES = 5;
/** Stashes named that hang on no main stash: more than their strip shows on a wide screen. */
const MAX_LOOSE = 60;
const MAX_TAGS = 20;

type Cards = (ids: readonly string[]) => ReadonlyMap<string, StashCard>;

/**
 * The answer behind the map and `get_overview`.
 *
 * Every running stash is in it exactly once: as a main stash, among its
 * `leaves` or in its `more`, among the `loose` ones or in their `more`. Ended
 * ones count in `ended`, for the store and below the main stash they hang on.
 *
 * With a `time` the same holds for the stashes inside it, and main stashes are
 * chosen among them; totals, changes and tags stay those of the store.
 *
 * Until most stashes have their ties only totals, changes and tags are filled.
 */
export function buildOverview(knowledge: Knowledge, since: string, time?: MapTime): Overview {
  // One transaction, so that a write of another process cannot fall between two counts.
  return knowledge.db.transaction((): Overview => {
    const now = new Date();
    const { window, readiness } = knowledge;
    const running = readRunning(knowledge);
    const store = { ...storeAt(knowledge, since, now, running.length), tags: topTags(knowledge) };
    const none = { mains: [], lines: [], loose: { items: [], more: 0 } };
    if (!readiness.ofStore()) {
      const look = time === undefined ? null : window.look(running, now, time).window;
      return { ready: false, ...store, window: look, ...none };
    }

    const all = time === undefined;
    const map = all ? wholeMap(knowledge, running) : window.at(running, now, time);
    const cards: Cards = (ids) => knowledge.cards.read(ids);
    const { homes, ...picture } = pictureOf(knowledge, map.mains, map.inside, cards);
    return {
      ready: true,
      ...store,
      window: map.window,
      // An agent may say "part of" a stash that is no sign; here the sign counts.
      changed: store.changed.map((stash) => ({ ...stash, main: homes.get(stash.id) ?? null })),
      ...picture,
    };
  })();
}

/**
 * The same answer for every time in `MAP_TIMES` at once, each stash named only once.
 * With `find` for the hits of a search alone, and with its own map for all time.
 */
export function buildLevels(
  knowledge: Knowledge,
  since: string,
  find?: () => SearchHits,
): MapLevels {
  return knowledge.db.transaction((): MapLevels => {
    const now = new Date();
    const { hits, match } = find?.() ?? {};
    const running = readRunning(knowledge, hits);
    const { window, readiness } = knowledge;
    const answer: MapLevels = {
      ready: readiness.ofStore(),
      ...(match && { match }),
      ...storeAt(knowledge, since, now, running.length, hits),
      names: {},
      signs: {},
      levels: [],
    };
    if (!answer.ready) return answer;

    const windows = hits
      ? window.all(running, now, hits)
      : [wholeMap(knowledge, running), ...window.all(running, now)];
    const cards = remember((ids) => knowledge.cards.read(ids));
    // In one query instead of one for each time.
    cards(windows.flatMap(({ mains }) => mains.map(({ id }) => id)));
    const name = ({ id, sign, name }: { id: string; sign: string; name: string }) => {
      answer.names[id] ??= { sign, name };
      return id;
    };
    answer.levels = windows.map(({ window, mains, inside }): MapLevel => {
      const { homes, lines, loose, ...picture } = pictureOf(knowledge, mains, inside, cards);
      const changed = answer.changed.flatMap(({ id }) => {
        const home = homes.get(id);
        return home ? [[id, home]] : [];
      });
      return {
        window,
        mains: picture.mains.map(({ leaves, state, state_by, updated, ...main }) => {
          answer.signs[main.id] ??= { state, state_by, updated };
          const { cell, size, more, ended } = main;
          const hanging = leaves.map((leaf) => ({ id: name(leaf), why: leaf.why }));
          return { id: name(main), cell, size, more, ended, leaves: hanging };
        }),
        lines,
        loose: { items: loose.items.map(name), more: loose.more },
        homes: Object.fromEntries(changed),
      };
    });
    if (hits) {
      const [{ homes }] = answer.levels;
      answer.changed = answer.changed.map((it) => ({ ...it, main: homes[it.id] ?? null }));
    }
    return answer;
  })();
}

/** The slow part of `buildLevels` ahead of it, in steps between which others are served. */
export function* prepareLevels(
  knowledge: Knowledge,
  find?: () => SearchHits,
): Generator<void, void> {
  if (!knowledge.readiness.ofStore()) return;
  const hits = find?.().hits;
  if (hits) yield;
  yield* knowledge.window.prepare(readRunning(knowledge, hits), new Date(), hits);
}

/** What the map holds when it looks at no time. */
function wholeMap({ map }: Knowledge, running: readonly Running[]) {
  return { window: null, mains: map.mains(), inside: running.map(({ id }) => id) };
}

/** What does not depend on the time the map looks at; of a search about its hits alone. */
function storeAt(
  { db, changes }: Knowledge,
  since: string,
  now: Date,
  running: number,
  hits?: Hits,
): Pick<Overview, 'as_of' | 'since' | 'total' | 'ended' | 'changed' | 'changed_total'> {
  const total = hits?.size ?? (db.prepare('SELECT COUNT(*) FROM stashes').pluck().get() as number);
  const changed: { items: ChangedStash[]; total: number } = hits
    ? changes.since(since, MAX_CHANGED, hits)
    : changes.since(since, MAX_CHANGED);
  return {
    as_of: now.toISOString(),
    since,
    total,
    ended: total - running,
    changed: changed.items,
    changed_total: changed.total,
  };
}

/** Signs, lines and the stashes on their own; `homes` is the main stash of each that hangs on one. */
function pictureOf(
  knowledge: Knowledge,
  mains: readonly MainRow[],
  inside: readonly string[],
  cards: Cards,
): Pick<Overview, 'mains' | 'lines' | 'loose'> & { homes: Map<string, string> } {
  const { signs, homes } = signsOf(knowledge, mains, cards);
  const placed = new Set(mains.map(({ id }) => id));
  const loose = inside.filter((id) => !placed.has(id) && !homes.has(id));
  const named = cards(loose.slice(0, MAX_LOOSE));
  return {
    mains: signs,
    lines: linesOf(mains),
    loose: {
      items: loose.slice(0, MAX_LOOSE).flatMap((id) => {
        const card = named.get(id);
        return card ? [{ id, sign: card.sign, name: card.name }] : [];
      }),
      more: Math.max(0, loose.length - MAX_LOOSE),
    },
    homes,
  };
}

/** Main stashes as signs, and the main stash of every stash that hangs on one. */
function signsOf(
  { map }: Knowledge,
  mains: readonly MainRow[],
  cards: Cards,
): { signs: MapSign[]; homes: Map<string, string> } {
  const known = cards(mains.map(({ id }) => id));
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

/** Asks for each stash only once. */
function remember(read: Cards): Cards {
  const known = new Map<string, StashCard>();
  return (ids) => {
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length > 0) for (const [id, card] of read(missing)) known.set(id, card);
    return known;
  };
}

/** Newest change first, so what changed leads the stashes on their own; only those in `hits`. */
function readRunning({ db }: Knowledge, hits?: Hits): Running[] {
  const running = db
    .prepare(
      `SELECT s.id, ${changedAtSql('s')} AS changed_at FROM stashes s WHERE NOT ${endedSql('s')}
       ORDER BY changed_at DESC, s.id`,
    )
    .all() as Running[];
  return hits ? running.filter(({ id }) => hits.has(id)) : running;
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
