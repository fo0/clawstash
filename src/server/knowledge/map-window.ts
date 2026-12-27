import type Database from 'better-sqlite3';
import type { Tie } from '../../knowledge-types';
import { MAP_DAYS } from '../../map-days';
import { byRank, linesBetween, pickMains, rankOf, type Ranked } from './map-rank';
import type { MainRow, MapStore, Place } from './map-store';
import { countAllReads } from './reads';
import { bestFreeCell, CELLS } from './rules/placement';
import type { TieLine, TieStore } from './tie-store';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Stashes ranked for one window: to find out which ties of a stash are shown
 * takes most of the time, and this process serves everything else meanwhile.
 */
const MAX_RANKED = 100;
/** Stashes whose ties are read in one go when there is time to serve others in between. */
const SLICE = 100;

/** A running stash and when it changed (`changedAtSql`). */
export interface Running {
  id: string;
  changed_at: string;
}

/** One window on the way to a shorter one. */
interface Step {
  days: number;
  from: string;
  inside: ReadonlySet<string>;
  /** Those that are ranked. */
  ids: readonly string[];
}

/** The main stashes of the last `days` days. */
export interface WindowMains {
  days: number;
  from: string;
  mains: MainRow[];
}

export function windowStart(now: Date, days: number): string {
  return new Date(now.getTime() - days * DAY_MS).toISOString();
}

export function idsSince(running: readonly Running[], from: string): string[] {
  return running.filter(({ changed_at }) => changed_at >= from).map(({ id }) => id);
}

/**
 * The main stashes of a time window: the rule of the map, for the stashes inside
 * alone. A shorter window is read as a step on the way from the whole map: what is
 * shown stays, in its cell, until it falls out of the time, and only what is free
 * then is filled anew. So a zoom changes a few signs at a time. Never stored.
 *
 * What does not depend on the window is kept in memory until the store changes.
 */
export class MapWindow {
  private readonly ownWrites: Database.Statement;
  private readonly logged: Database.Statement;
  private readonly otherWrites: Database.Statement;
  /** What `versions()` said when the rest here was empty. */
  private seen = { content: '', reads: '' };
  private reads: Map<string, number> | null = null;
  private byPromise: string[] | null = null;
  /** Ties of the stashes ranked so far. */
  private readonly near = new Map<string, TieLine[]>();
  /** The same with what the other stash says, of the main stashes so far. */
  private readonly shown = new Map<string, Tie[]>();

  constructor(
    private readonly db: Database.Database,
    private readonly ties: TieStore,
    private readonly map: MapStore,
  ) {
    this.ownWrites = db.prepare('SELECT total_changes()').pluck();
    this.logged = db.prepare('SELECT COALESCE(MAX(rowid), 0) FROM access_log').pluck();
    this.otherWrites = db.prepare('PRAGMA data_version').pluck();
  }

  /**
   * `reads` moves with every write, `content` with every one but a row this process
   * adds to the access log: agents read all the time, and that changes no text, no
   * tie and nobody's end.
   */
  versions(): { content: string; reads: string } {
    const [own, logged] = [this.ownWrites.get() as number, this.logged.get() as number];
    const other = this.otherWrites.get();
    return { content: `${own - logged} ${other}`, reads: `${own} ${other}` };
  }

  /** The strongest first; `running` are all there are. The caller holds a transaction. */
  mains(running: readonly Running[], now: Date, days: number): MainRow[] {
    this.forgetOld();
    const windows = [...MAP_DAYS.filter((wider) => wider > days), days];
    const steps = this.stepsOf(running, now, windows);
    this.loadNear(steps.flatMap(({ ids }) => ids));
    return this.rowsOf(steps.at(-1)!, this.placesOf(steps).at(-1)!);
  }

  /** The same for every time in `MAP_DAYS`. */
  all(running: readonly Running[], now: Date): WindowMains[] {
    this.forgetOld();
    const steps = this.stepsOf(running, now, MAP_DAYS);
    this.loadNear(steps.flatMap(({ ids }) => ids));
    const places = this.placesOf(steps);
    this.loadShown(places.flat());
    return steps.map((step, i) => ({
      ...{ days: step.days, from: step.from },
      mains: this.rowsOf(step, places[i]),
    }));
  }

  /**
   * What takes long in `all`, in steps of about 10 ms with 5,000 stashes, so that
   * others are served in between. Ends early when the store changes meanwhile.
   */
  *prepare(running: readonly Running[], now: Date): Generator<void, void> {
    this.forgetOld();
    const { content } = this.seen;
    const steps = this.stepsOf(running, now, MAP_DAYS);
    const ids = [...new Set(steps.flatMap((step) => step.ids))];
    for (let i = 0; i < ids.length; i += SLICE) {
      yield;
      if (this.versions().content !== content) return;
      this.loadNear(ids.slice(i, i + SLICE));
    }
    yield;
    if (this.versions().content !== content) return;
    this.loadShown(this.placesOf(steps).flat());
    yield;
  }

  private forgetOld(): void {
    const { content, reads } = this.versions();
    if (reads !== this.seen.reads) this.reads = this.byPromise = null;
    if (content !== this.seen.content) {
      this.near.clear();
      this.shown.clear();
    }
    this.seen = { content, reads };
    this.reads ??= countAllReads(this.db);
  }

  private stepsOf(running: readonly Running[], now: Date, windows: readonly number[]): Step[] {
    return windows.map((days) => {
      const from = windowStart(now, days);
      const inside = idsSince(running, from);
      return { days, from, inside: new Set(inside), ids: this.toRank(running, inside) };
    });
  }

  /** From one window to the next shorter one, beginning at the map of the store. */
  private placesOf(steps: readonly Step[]): Place[][] {
    const map = this.map.places();
    const owned = new Set(map.map(({ cell }) => cell));
    const nobodys = Array.from({ length: CELLS }, (_, cell) => cell).filter((it) => !owned.has(it));
    let shown: readonly Place[] = map;
    return steps.map(({ inside, ids }) => {
      const ranking = this.rank(ids, inside);
      const cells = new Map(shown.map(({ id, cell }) => [id, cell]));
      const stay = ranking.filter(({ id }) => cells.has(id));
      const come = pickMains(ranking, stay, CELLS - stay.length);
      const kept = stay.map(({ id }) => ({ id, cell: cells.get(id)! }));
      return (shown = [...kept, ...placesFor(come, stay, kept, nobodys)]);
    });
  }

  private rowsOf({ from }: Step, places: readonly Place[]): MainRow[] {
    this.loadShown(places);
    const ties = new Map(
      places.map(({ id }) => [id, this.shown.get(id)!.filter((tie) => tie.updated >= from)]),
    );
    return this.map.rowsOf(places, ties, this.reads!);
  }

  /**
   * Of more stashes than are ranked those that would rank highest if every tie
   * counted, also the weak ones and those to stashes outside: two sums over the
   * store, no look at single ties. And those on the map; whoever is shown in one
   * window is so among the ranked ones of the next.
   */
  private toRank(running: readonly Running[], inside: readonly string[]): readonly string[] {
    if (inside.length <= MAX_RANKED) return inside;
    const isInside = new Set(inside);
    this.byPromise ??= this.sortByPromise(running);
    const ids = new Set<string>();
    for (const id of this.byPromise) {
      if (ids.size === MAX_RANKED) break;
      if (isInside.has(id)) ids.add(id);
    }
    for (const { id } of this.map.places()) if (isInside.has(id)) ids.add(id);
    return [...ids];
  }

  private sortByPromise(running: readonly Running[]): string[] {
    const weights = this.ties.sums();
    return running
      .map(({ id }) => rankOf(id, this.reads!.get(id), [{ id: '', weight: weights.get(id) ?? 0 }]))
      .sort(byRank)
      .map(({ id }) => id);
  }

  private rank(ids: readonly string[], inside: ReadonlySet<string>): Ranked[] {
    const near = (id: string) => this.near.get(id)!.filter((tie) => inside.has(tie.id));
    return ids.map((id) => rankOf(id, this.reads!.get(id), near(id))).sort(byRank);
  }

  private loadNear(ids: readonly string[]): void {
    const missing = [...new Set(ids)].filter((id) => !this.near.has(id));
    if (missing.length === 0) return;
    const lines = this.ties.linesFor(missing);
    for (const id of missing) this.near.set(id, lines.get(id) ?? []);
  }

  /** Main stashes are ranked ones, so their ties are there. */
  private loadShown(places: readonly Place[]): void {
    const missing = places.map(({ id }) => id).filter((id) => !this.shown.has(id));
    if (missing.length === 0) return;
    const ties = this.ties.shownFor(missing, this.near);
    for (const id of missing) this.shown.set(id, ties.get(id) ?? []);
  }
}

/**
 * Free cells for the signs that come to those that `stay`, the strongest first: if
 * possible one of `nobodys`, which no stash owns on the map of the store.
 */
function placesFor(
  come: readonly Ranked[],
  stay: readonly Ranked[],
  kept: readonly Place[],
  nobodys: readonly number[],
): Place[] {
  const signs = [...stay];
  const cells = kept.map(({ cell }) => cell);
  return come.map((stash) => {
    signs.push(stash);
    const lines = linesBetween(signs);
    // Never null: at most as many are picked as there are cells.
    const cell = bestFreeCell(cells, lines, nobodys) ?? bestFreeCell(cells, lines)!;
    cells.push(cell);
    return { id: stash.id, cell };
  });
}
