import type Database from 'better-sqlite3';
import type { Overview, Tie } from '../../knowledge-types';
import { MAP_TIMES, type MapTime } from '../../map-days';
import { byRank, linesBetween, pickMains, RANKED_TIES, rankOf, type Ranked } from './map-rank';
import type { MainRow, MapStore, Place } from './map-store';
import { lookAt, stepsTo, type Look, type Running, type TiesOf } from './map-times';
import { countAllReads } from './reads';
import { bestFreeCell, CELLS } from './rules/placement';
import type { TieLine, TieStore } from './tie-store';

/**
 * Stashes ranked for one window: to find out which ties of a stash are shown
 * takes most of the time, and this process serves everything else meanwhile.
 */
const MAX_RANKED = 100;
/** In a search so many of them only because they match best, whatever they are tied to. */
const BEST_RANKED = 50;
/** Stashes whose ties are read in one go when there is time to serve others in between. */
const SLICE = 100;

/** Every hit of a search, the best first, and how well each matches (`searchHits`). */
export type Hits = ReadonlyMap<string, number>;

/** `Look` for all time as well, whose `window` is null. */
type AnyLook = Omit<Look, 'window'> & Pick<Overview, 'window'>;

/** One time on the way to a shorter one. */
interface Step {
  look: AnyLook;
  inside: ReadonlySet<string>;
  /** Those that are ranked. */
  ids: readonly string[];
}

/** What the map holds at a time, and its main stashes, the strongest first. */
export interface WindowMains extends AnyLook {
  mains: MainRow[];
}

/**
 * The main stashes of a time window: the rule of the map, for the stashes inside
 * alone. A shorter window is read as a step on the way from the whole map: what is
 * shown stays, in its cell, until it falls out of the time, and only what is free
 * then is filled anew. So a zoom changes a few signs at a time. Only in `auto`
 * signs also give way, to those that have to be there. Never stored.
 *
 * With the `hits` of a search only they are there, and their match counts for the
 * rank. The first step is then a map of all time of its own: the one of the store
 * cut down to hits would show what is well connected and not what fits the words.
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
  /** The same for a search, from its first step to its answer. */
  private readonly byPromiseIn = new WeakMap<Hits, string[]>();
  private sums: Map<string, number> | null = null;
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

  /** `running` are all there are, newest change first. The caller holds a transaction. */
  at(running: readonly Running[], now: Date, time: MapTime): WindowMains {
    this.forgetOld();
    const steps = this.stepsOf(running, now, stepsTo(time));
    this.loadNear(steps.flatMap(({ ids }) => ids));
    return this.mainsOf(steps.at(-1)!, this.placesOf(steps).at(-1)!);
  }

  /**
   * The same for every time in `MAP_TIMES`. With `hits`, of which `running` are the
   * running ones, all time comes before them.
   */
  all(running: readonly Running[], now: Date, hits?: Hits): WindowMains[] {
    this.forgetOld();
    const steps = this.stepsOf(running, now, timesOf(hits), hits);
    this.loadNear(steps.flatMap(({ ids }) => ids));
    const places = this.placesOf(steps, hits);
    this.loadShown(places.flat());
    return steps.map((step, i) => this.mainsOf(step, places[i], hits));
  }

  /** Without main stashes, for a store that has none yet. */
  look(running: readonly Running[], now: Date, time: MapTime): Look {
    this.forgetOld();
    return lookAt(running, now, time, this.tiesOf);
  }

  /**
   * What takes long in `all`, in steps of about 10 ms with 5,000 stashes, so that
   * others are served in between. Ends early when the store changes meanwhile.
   */
  *prepare(running: readonly Running[], now: Date, hits?: Hits): Generator<void, void> {
    this.forgetOld();
    const { content } = this.seen;
    const steps = this.stepsOf(running, now, timesOf(hits), hits);
    const ids = [...new Set(steps.flatMap((step) => step.ids))];
    for (let i = 0; i < ids.length; i += SLICE) {
      yield;
      if (this.versions().content !== content) return;
      this.loadNear(ids.slice(i, i + SLICE));
    }
    yield;
    if (this.versions().content !== content) return;
    this.loadShown(this.placesOf(steps, hits).flat());
    yield;
  }

  private forgetOld(): void {
    const { content, reads } = this.versions();
    if (reads !== this.seen.reads) this.reads = this.byPromise = null;
    if (content !== this.seen.content) {
      this.near.clear();
      this.shown.clear();
      this.sums = null;
    }
    this.seen = { content, reads };
    this.reads ??= countAllReads(this.db);
  }

  private stepsOf(
    running: readonly Running[],
    now: Date,
    times: readonly (MapTime | null)[],
    hits?: Hits,
  ): Step[] {
    const first: string[] = [];
    let promising: string[] | undefined;
    return times.map((time) => {
      const look: AnyLook =
        time === null
          ? { window: null, inside: running.map(({ id }) => id), first: [] }
          : lookAt(running, now, time, this.tiesOf);
      first.push(...look.first);
      const inside = new Set(look.inside);
      if (inside.size <= MAX_RANKED) return { look, inside, ids: look.inside };
      promising ??= this.byPromiseOf(running, hits);
      return { look, inside, ids: this.toRank(promising, inside, first, hits) };
    });
  }

  /**
   * From one window to the next shorter one, beginning at the map of the store, in
   * a search with nothing: there its places are only where a hit has its cell.
   */
  private placesOf(steps: readonly Step[], hits?: Hits): Place[][] {
    const map = this.map.places().filter(({ id }) => !hits || hits.has(id));
    const owned = new Set(map.map(({ cell }) => cell));
    const nobodys = Array.from({ length: CELLS }, (_, cell) => cell).filter((it) => !owned.has(it));
    let shown: readonly Place[] = hits ? [] : map;
    return steps.map(({ look: { first }, inside, ids }) => {
      const ranking = this.rank(ids, inside, hits);
      const cells = new Map(shown.map(({ id, cell }) => [id, cell]));
      const isFirst = new Set(first);
      // The strongest of the others keep their places, as far as the first leave some.
      const others = ranking.filter(({ id }) => cells.has(id) && !isFirst.has(id));
      const gone = new Set(others.slice(CELLS - first.length));
      const stay = ranking.filter((stash) => cells.has(stash.id) && !gone.has(stash));
      const fresh = first.filter((id) => !cells.has(id));
      const come = fresh.map((id) => ranking.find((stash) => stash.id === id)!);
      const mains = [...stay, ...come];
      come.push(...pickMains(ranking, mains, CELLS - mains.length));
      const kept = stay.map(({ id }) => ({ id, cell: cells.get(id)! }));
      return (shown = [...kept, ...placesFor(come, stay, kept, map, nobodys)]);
    });
  }

  private mainsOf({ look, inside }: Step, places: readonly Place[], hits?: Hits): WindowMains {
    this.loadShown(places);
    const from = look.window?.from ?? '';
    // Of the ended ones, which are never inside, those of the same time.
    const isShown = (tie: Tie) =>
      tie.ended ? tie.updated >= from && (!hits || hits.has(tie.id)) : inside.has(tie.id);
    const ties = new Map(places.map(({ id }) => [id, this.shown.get(id)!.filter(isShown)]));
    return {
      ...look,
      // The best first, so that they lead the stashes on their own.
      inside: hits ? [...hits.keys()].filter((id) => inside.has(id)) : look.inside,
      mains: this.map.rowsOf(places, ties, this.reads!, hits),
    };
  }

  /**
   * Of more stashes than are ranked the most promising ones, in a search first the
   * best hits. And those on the map and the `first` ones up to here; whoever is
   * shown in one window is so among the ranked ones of the next.
   */
  private toRank(
    promising: readonly string[],
    inside: ReadonlySet<string>,
    first: readonly string[],
    hits?: Hits,
  ): readonly string[] {
    const ids = new Set<string>();
    const take = (from: Iterable<string>, most = Infinity) => {
      for (const id of from) {
        if (ids.size >= most) return;
        if (inside.has(id)) ids.add(id);
      }
    };
    if (hits) take(hits.keys(), BEST_RANKED);
    take(promising, MAX_RANKED);
    take(this.map.places().map(({ id }) => id));
    take(first);
    return [...ids];
  }

  private byPromiseOf(running: readonly Running[], hits?: Hits): string[] {
    if (!hits) return (this.byPromise ??= this.sortByPromise(running));
    const kept = this.byPromiseIn.get(hits) ?? this.sortByPromise(running, hits);
    this.byPromiseIn.set(hits, kept);
    return kept;
  }

  /**
   * Those first that would rank highest if every tie counted, also the weak ones and
   * those to stashes outside: two sums over the store, no look at single ties. Of
   * hits no more than can count, or a hub would hide what fits the words.
   */
  private sortByPromise(running: readonly Running[], hits?: Hits): string[] {
    this.sums ??= this.ties.sums();
    const most = hits ? RANKED_TIES : Infinity;
    return running
      .map(({ id }) => {
        const weight = Math.min(this.sums!.get(id) ?? 0, most);
        return rankOf(id, this.reads!.get(id), [{ id: '', weight }], hits?.get(id));
      })
      .sort(byRank)
      .map(({ id }) => id);
  }

  private rank(ids: readonly string[], inside: ReadonlySet<string>, hits?: Hits): Ranked[] {
    const near = (id: string) => this.near.get(id)!.filter((tie) => inside.has(tie.id));
    return ids.map((id) => rankOf(id, this.reads!.get(id), near(id), hits?.get(id))).sort(byRank);
  }

  private readonly tiesOf: TiesOf = (ids) => {
    this.loadNear(ids);
    return new Map(ids.map((id) => [id, this.near.get(id)!]));
  };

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

/** The steps of `all`; null is all time, which without a search is the map of the store. */
function timesOf(hits: Hits | undefined): readonly (MapTime | null)[] {
  return hits ? [null, ...MAP_TIMES] : MAP_TIMES;
}

/**
 * Free cells for the signs that come to those that `stay`. One with a place on the
 * `map` of the store takes that, and before the others, so that none of them is in
 * it: `auto` brings back what is too old for the longer time, or gave way before.
 * Then the strongest first, if possible in one of `nobodys`, which no stash owns.
 */
function placesFor(
  come: readonly Ranked[],
  stay: readonly Ranked[],
  kept: readonly Place[],
  map: readonly Place[],
  nobodys: readonly number[],
): Place[] {
  const signs = [...stay];
  const cells = kept.map(({ cell }) => cell);
  const own = new Map(
    map.filter(({ cell }) => !cells.includes(cell)).map(({ id, cell }) => [id, cell]),
  );
  const home = come.filter(({ id }) => own.has(id));
  signs.push(...home);
  const back = home.map(({ id }) => ({ id, cell: own.get(id)! }));
  cells.push(...back.map(({ cell }) => cell));
  const others = come.filter(({ id }) => !own.has(id));
  const fresh = others.map((stash) => {
    signs.push(stash);
    const lines = linesBetween(signs);
    // Never null: at most as many are picked as there are cells.
    const cell = bestFreeCell(cells, lines, nobodys) ?? bestFreeCell(cells, lines)!;
    cells.push(cell);
    return { id: stash.id, cell };
  });
  return [...back, ...fresh];
}
