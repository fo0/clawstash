import type Database from 'better-sqlite3';
import type { BelongsTo, Tie } from '../../knowledge-types';
import { endedSql } from './ended';
import {
  byCloseness,
  byRank,
  canBeHome,
  linesBetween,
  pickMains,
  rankOf,
  swapFor,
  type Home,
  type Ranked,
} from './map-rank';
import { countReads } from './reads';
import { bestFreeCell, CELLS, place } from './rules/placement';
import type { ShortNames } from './short-names';
import { writeInTurn, type Slice } from './slices';
import type { TieStore } from './tie-store';

/** `app_settings` key: when main stashes were last compared with the others; ahead while paused. */
const PASS_KEY = 'map_pass';
/** Main stashes that may give way to a stronger stash at one such pass, once a day. */
const MAX_SWAPS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
const PAUSE_DAYS = 14;
/**
 * An ended main stash keeps its cell this long, unseen: undoing an archive
 * brings the sign back to its place. Counted from the first refresh that sees it.
 */
const KEEP_ENDED_MS = 60_000;
/** Stashes ranked in one slice of work. */
const RANK_SLICE = 25;

/** Untied stashes a finished store may have: this many, or this share of all. */
const MAX_UNTIED = 5;
const MAX_UNTIED_SHARE = 0.05;

/** A main stash with its place (`map_places`). */
export interface MainRow {
  id: string;
  cell: number;
  size: 1 | 2 | 3;
  /** The ties shown for it. */
  ties: Tie[];
}

export interface Place {
  id: string;
  cell: number;
}

/** False while so many stashes wait for their ties that a map would be wrong. */
export function hasTies(db: Database.Database): boolean {
  const { total, untied } = db
    .prepare(
      `SELECT COUNT(*) AS total, COUNT(CASE WHEN COALESCE(i.tied_n, 0) = 0 THEN 1 END) AS untied
       FROM stashes s LEFT JOIN stash_index i ON i.stash_id = s.id`,
    )
    .get() as { total: number; untied: number };
  return untied <= Math.max(MAX_UNTIED, total * MAX_UNTIED_SHARE);
}

/**
 * The main stashes, their places on the map and what hangs on them.
 *
 * The map is a place people remember, so a sign never changes its cell. A main
 * stash leaves only when it is deleted or ended, or when another one adds clearly
 * more at the daily pass; the next one takes the cell that is free then.
 */
export class MapStore {
  /** Ended main stashes that still hold a cell, with the moment that was noticed. */
  private leaving = new Map<string, number>();

  constructor(
    private readonly db: Database.Database,
    private readonly names: ShortNames,
    private readonly ties: TieStore,
  ) {}

  /**
   * Fills free cells and swaps main stashes, one slice of work per step. Stores
   * nothing between two steps, so it may be dropped anywhere, and two processes
   * may run it at once: what is written is checked against the store as it is then.
   */
  *refresh(): Generator<Slice, void> {
    yield* this.releaseEnded();
    if (!this.isPassDue() && !this.hasRoom()) return;
    if (!hasTies(this.db)) return;
    yield;
    const ranking = yield* this.rank();
    if (this.places().length === 0) yield* this.placeFirst(ranking);
    else yield* writeInTurn(this.db, () => this.settle(ranking));
  }

  /**
   * After an import, which empties the access log: no swaps until its reads say
   * something again. Free cells are filled as ever.
   */
  pause(): void {
    // The next pass comes a day after the stored date.
    this.savePass(Date.now() + (PAUSE_DAYS - 1) * DAY_MS);
  }

  /** Whether the main stashes of this store have been given places. */
  isLaidOut(): boolean {
    return this.places().length > 0;
  }

  /** The strongest first. */
  mains(): MainRow[] {
    const places = this.runningPlaces();
    const ids = places.map(({ id }) => id);
    return this.rowsOf(places, this.ties.shownFor(ids), countReads(this.db, ids));
  }

  /**
   * The stashes in `places` as main stashes, the strongest first; `ties` are those
   * that count, `hits` those of a search, with how well they match.
   */
  rowsOf(
    places: readonly Place[],
    ties: ReadonlyMap<string, Tie[]>,
    reads: ReadonlyMap<string, number>,
    hits?: ReadonlyMap<string, number>,
  ): MainRow[] {
    return places
      .map((row) => {
        const { id } = row;
        return { ...row, ...rankOf(id, reads.get(id), ties.get(id), hits?.get(id)) };
      })
      .sort(byRank)
      .map(({ id, cell }, i) => ({
        id,
        cell,
        size: i < 5 ? 3 : i < 12 ? 2 : 1,
        ties: ties.get(id) ?? [],
      }));
  }

  /**
   * What hangs on each of `mains`, which are all there are: the closest first,
   * and every stash on one at most. `why` reads from the main stash.
   */
  leaves(mains: readonly MainRow[]): Map<string, Tie[]> {
    const ids = new Set(mains.map(({ id }) => id));
    const parts = this.partsOf('target_id', [...ids]);
    const homes = new Map<string, Home & { tie: Tie }>();
    for (const { id, ties } of mains) {
      for (const tie of ties) {
        if (ids.has(tie.id)) continue;
        const isPart = parts.get(tie.id)?.has(id) ?? false;
        const home = { id, isPart, isMain: true, weight: tie.weight, tie };
        const other = homes.get(tie.id);
        if (canBeHome(home) && (!other || byCloseness(home, other) < 0)) homes.set(tie.id, home);
      }
    }
    const closestFirst = [...homes.values()].sort((a, b) =>
      byCloseness({ ...a, id: a.tie.id }, { ...b, id: b.tie.id }),
    );
    const leaves = new Map<string, Tie[]>(mains.map(({ id }) => [id, []]));
    for (const { id, tie } of closestFirst) leaves.get(id)!.push(tie);
    return leaves;
  }

  /**
   * The stash each of `ids` hangs on; one without is missing in the map. An agent
   * may say "part of" a stash that is no main stash: that is the answer here,
   * while on the map such a stash hangs on its closest main stash.
   */
  belongs(ids: readonly string[]): Map<string, BelongsTo> {
    const mains = new Set(this.runningPlaces().map(({ id }) => id));
    const others = ids.filter((id) => !mains.has(id));
    const parts = this.partsOf('stash_id', others);
    const belongs = new Map<string, BelongsTo>();
    for (const [stash, ties] of this.ties.linesFor(others)) {
      const homes = ties
        .map(({ id, weight, why }) => {
          const isPart = parts.get(stash)?.has(id) ?? false;
          return { id, isPart, isMain: mains.has(id), weight, why };
        })
        .filter(canBeHome);
      if (homes.length === 0) continue;
      const { id, why } = homes.reduce((a, b) => (byCloseness(b, a) < 0 ? b : a));
      belongs.set(stash, { id, sign: this.names.get(id), why });
    }
    return belongs;
  }

  /** "Part of" links of or to `ids`: what each stash is part of. */
  private partsOf(end: 'stash_id' | 'target_id', ids: readonly string[]): Map<string, Set<string>> {
    const rows = this.db
      .prepare(
        `SELECT stash_id AS part, target_id AS whole FROM stash_links
         WHERE kind = 'part_of' AND ${end} IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(ids)) as { part: string; whole: string }[];
    const parts = new Map<string, Set<string>>();
    for (const { part, whole } of rows) {
      parts.set(part, (parts.get(part) ?? new Set()).add(whole));
    }
    return parts;
  }

  // === Places ===

  /** Every place, also those that ended main stashes still hold. */
  places(): Place[] {
    return this.db
      .prepare('SELECT stash_id AS id, cell FROM map_places ORDER BY cell')
      .all() as Place[];
  }

  // CROSS JOIN: from the 20 places to their stashes, never through all stashes.
  private runningPlaces(): Place[] {
    return this.db
      .prepare(
        `SELECT p.stash_id AS id, p.cell FROM map_places p CROSS JOIN stashes s ON s.id = p.stash_id
         WHERE NOT ${endedSql('s')} ORDER BY p.cell`,
      )
      .all() as Place[];
  }

  private endedPlaces(): string[] {
    return this.db
      .prepare(
        `SELECT p.stash_id FROM map_places p CROSS JOIN stashes s ON s.id = p.stash_id
         WHERE ${endedSql('s')}`,
      )
      .pluck()
      .all() as string[];
  }

  private put(id: string, cell: number): void {
    this.db
      .prepare('INSERT INTO map_places (stash_id, cell, placed_at) VALUES (?, ?, ?)')
      .run(id, cell, new Date().toISOString());
  }

  private remove(id: string): void {
    this.db.prepare('DELETE FROM map_places WHERE stash_id = ?').run(id);
  }

  /** Whether a cell is free and a running stash is not on the map. */
  private hasRoom(): boolean {
    if (this.places().length >= CELLS) return false;
    const waiting = this.db
      .prepare(
        `SELECT 1 FROM stashes s WHERE NOT ${endedSql('s')}
           AND NOT EXISTS (SELECT 1 FROM map_places p WHERE p.stash_id = s.id) LIMIT 1`,
      )
      .get();
    return waiting !== undefined;
  }

  private *releaseEnded(): Generator<Slice, void> {
    const now = Date.now();
    const ended = this.endedPlaces();
    const since = new Map(ended.map((id) => [id, this.leaving.get(id) ?? now]));
    this.leaving = since;
    if (![...since.values()].some(isOver)) return;
    yield* writeInTurn(this.db, () => {
      for (const id of this.endedPlaces()) if (isOver(since.get(id) ?? now)) this.remove(id);
    });

    function isOver(noticed: number): boolean {
      return now - noticed >= KEEP_ENDED_MS;
    }
  }

  // === Choosing ===

  /** All running stashes, the strongest first. */
  private *rank(): Generator<void, Ranked[]> {
    const ids = this.runningIds();
    const running = new Set(ids);
    yield;
    const ranking: Ranked[] = [];
    for (let i = 0; i < ids.length; i += RANK_SLICE) {
      const slice = ids.slice(i, i + RANK_SLICE);
      const ties = this.ties.linesFor(slice);
      const reads = countReads(this.db, slice);
      for (const id of slice) {
        const near = ties.get(id)?.filter((tie) => running.has(tie.id));
        ranking.push(rankOf(id, reads.get(id), near));
      }
      yield;
    }
    return ranking.sort(byRank);
  }

  private runningIds(): string[] {
    return this.db
      .prepare(`SELECT s.id FROM stashes s WHERE NOT ${endedSql('s')}`)
      .pluck()
      .all() as string[];
  }

  /** An empty map: searches a cell for every main stash at once. */
  private *placeFirst(ranking: Ranked[]): Generator<Slice, void> {
    const chosen: Ranked[] = [];
    while (chosen.length < CELLS) {
      const [next] = pickMains(ranking, chosen, 1);
      if (!next) break;
      chosen.push(next);
      yield;
    }
    if (chosen.length === 0) return;
    const cells = yield* place(chosen.length, linesBetween(chosen));
    yield* writeInTurn(this.db, () => {
      if (this.places().length > 0) return;
      const running = new Set(this.runningIds());
      chosen.forEach(({ id }, i) => running.has(id) && this.put(id, cells[i]));
      if (!(this.passAge() < 0)) this.savePass();
    });
  }

  /**
   * Main stashes that are there stay where they are, but for the swaps of the
   * day. The caller holds the write lock, so that what is read is what is changed.
   */
  private settle(ranking: Ranked[]): void {
    const running = new Set(this.runningIds());
    const ranked = ranking.filter(({ id }) => running.has(id));
    const byId = new Map(ranked.map((stash) => [stash.id, stash]));
    const placed = () => this.places().map(({ id, cell }) => ({ stash: byId.get(id), cell }));
    const mains = () => placed().flatMap(({ stash }) => stash ?? []);
    const add = (stash: Ranked) => {
      const signs = placed();
      const cell = bestFreeCell(
        signs.map((sign) => sign.cell),
        linesBetween([...signs.map((sign) => sign.stash), stash]),
      );
      if (cell !== null) this.put(stash.id, cell);
    };

    for (const stash of pickMains(ranked, mains(), CELLS - placed().length)) add(stash);
    if (!this.isPassDue()) return;
    // Places without a date that makes sense get a day first.
    const swaps = Number.isNaN(this.passAge()) ? 0 : MAX_SWAPS;
    for (let i = 0; i < swaps; i++) {
      const swap = swapFor(ranked, mains());
      if (!swap) break;
      this.remove(swap.leaves.id);
      add(swap.comes);
    }
    this.savePass();
  }

  /**
   * Time since the last pass, negative while paused. `NaN` when there was none or
   * its date is further ahead than a pause: the clock has jumped back.
   */
  private passAge(): number {
    const last = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .pluck()
      .get(PASS_KEY) as string | undefined;
    const age = Date.now() - Date.parse(last ?? '');
    return age >= -PAUSE_DAYS * DAY_MS ? age : NaN;
  }

  private isPassDue(): boolean {
    return !(this.passAge() < DAY_MS);
  }

  private savePass(time = Date.now()): void {
    const date = new Date(time).toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(PASS_KEY, date, new Date().toISOString());
  }
}
