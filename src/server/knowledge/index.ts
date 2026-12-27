import type Database from 'better-sqlite3';
import type {
  Activity,
  AnswerRow,
  CheckRow,
  MapLevels,
  Overview,
  StashContext,
  StashExtras,
  Tie,
} from '../../knowledge-types';
import type { MapTime } from '../../map-days';
import type { SearchHits, Stash } from '../db-types';
import { readActivity } from './activity';
import { StashCards } from './cards';
import { ChangeStore } from './change-store';
import { FactStore } from './fact-store';
import { IndexStore } from './index-store';
import { LinkStore } from './link-store';
import { MapStore } from './map-store';
import { MapWindow } from './map-window';
import { buildLevels, buildOverview, prepareLevels } from './overview';
import { Readiness } from './readiness';
import { countReads } from './reads';
import { defaultSince, takeSeenBack } from './seen';
import { ShortNames } from './short-names';
import { TieStore } from './tie-store';

/** Ties shown for one stash. */
const MAX_RELATED = 18;
/** Ties in the answer to a write. */
const MAX_ECHO = 5;
/** Table rows above the hits of a search. */
const MAX_ANSWERS = 2;

/**
 * How long the map at all its times is answered from memory while agents only
 * read: the reads they add change the order of the signs slowly.
 */
const LEVELS_MS = 60_000;

/** What `Knowledge` needs from the store that owns it. */
export interface StashSource {
  getStash(id: string): Stash | null;
  resolveStashId(idOrPrefix: string): string | null;
  searchHits(query: string, filter: { tag?: string }): SearchHits;
}

/**
 * The only door to everything the server knows about stashes beyond their
 * content, for routes, MCP tools and `db.ts`.
 *
 * Links and map places are data. Index, ties and facts are derived from the
 * stashes: a failure there is logged and never fails the write that caused it,
 * and the builder repairs what is missing.
 *
 * `db` and the stores other than `links` are for the files of this folder.
 */
export class Knowledge {
  readonly names: ShortNames;
  readonly links: LinkStore;
  readonly cards: StashCards;
  readonly index: IndexStore;
  readonly facts: FactStore;
  readonly ties: TieStore;
  readonly map: MapStore;
  readonly window: MapWindow;
  readonly changes: ChangeStore;
  readonly readiness: Readiness;
  private kickBuilder: (() => void) | null = null;
  private levelsKept: { content: string; at: number; answer: MapLevels } | null = null;
  private levelsWork: Promise<MapLevels> | null = null;
  /** The maps of a search that are asked for, and the end of the last one. */
  private readonly searches = new Map<string, Promise<MapLevels>>();
  private lastSearch: Promise<unknown> = Promise.resolve();

  constructor(
    readonly db: Database.Database,
    private readonly stashes: StashSource,
  ) {
    this.names = new ShortNames(db);
    this.links = new LinkStore(db, (idOrPrefix) => stashes.resolveStashId(idOrPrefix));
    this.cards = new StashCards(db, this.names);
    this.index = new IndexStore(db);
    this.facts = new FactStore(db, this.cards);
    this.ties = new TieStore(db, this.cards);
    this.map = new MapStore(db, this.names, this.ties);
    this.window = new MapWindow(db, this.ties, this.map);
    this.changes = new ChangeStore(db, this.cards, this.map);
    this.readiness = new Readiness(db, this.map);
  }

  /** The builder registers here; `null` takes it out again. */
  setBuilder(kick: (() => void) | null): void {
    this.kickBuilder = kick;
  }

  /** Something the builder looks at may have changed. Never throws. */
  kick(): void {
    this.attempt('builder', undefined, () => this.kickBuilder?.());
  }

  /**
   * After every committed write or delete of a stash; `written` saves loading
   * it again. Never throws: a row that could not be built stays stale until the
   * builder gets to it.
   */
  wrote(id: string, written?: Stash): void {
    this.attempt(`index of stash ${id}`, undefined, () => {
      this.names.wrote(id);
      const stash = written ?? this.stashes.getStash(id);
      if (!stash) return;
      takeSeenBack(this.db, stash.updated_at);
      this.db.transaction(() => {
        this.index.write(stash);
        this.facts.write(stash);
        this.ties.compute(id);
      })();
    });
    this.kick();
  }

  /** After an import: nothing derived is left of the old store, and its reads are gone. Never throws. */
  reset(): void {
    this.names.clear();
    this.readiness.expire();
    this.attempt('reset', undefined, () => this.index.clear());
    this.attempt('pause of the map', undefined, () => this.map.pause());
    this.kick();
  }

  /**
   * What the answer to a write adds. The write is stored already, so a failure
   * here leaves the answer without it.
   */
  echo(id: string): { related: Tie[]; check: CheckRow[] } {
    return {
      related: this.attempt('related', [], () => this.ties.shown(id, MAX_ECHO)),
      check: this.attempt('check', [], () => this.facts.check(id)),
    };
  }

  /**
   * The extra fields of listed stashes, in one set of queries for all of them.
   * `change` comes only with a date.
   */
  describe(ids: string[], since?: string): Map<string, StashExtras> {
    const reads = countReads(this.db, ids);
    const belongs = this.map.belongs(ids);
    const changes = since === undefined ? undefined : this.changes.many(ids, since);
    const extras = new Map<string, StashExtras>();
    for (const [id, card] of this.cards.read(ids)) {
      const change = changes?.get(id);
      extras.set(id, {
        sign: card.sign,
        state: card.state,
        state_by: card.state_by,
        changed_at: card.changed_at,
        reads: reads.get(id) ?? 0,
        ended: card.ended,
        belongs: belongs.get(id) ?? null,
        ...(change && { change }),
      });
    }
    return extras;
  }

  context(id: string): StashContext {
    const ties = this.ties.shown(id, Infinity);
    return {
      ready: this.readiness.ofStash(id),
      related: ties.slice(0, MAX_RELATED),
      total: ties.length,
      belongs: this.map.belongs([id]).get(id) ?? null,
      changed: this.changes.one(id, this.since()),
    };
  }

  answer(query: string): AnswerRow[] {
    return this.facts.answer(query, MAX_ANSWERS);
  }

  /** `time` narrows the map to what is inside it: so many days, or `auto`. */
  overview(since?: string, time?: MapTime): Overview {
    return buildOverview(this, this.since(since), time);
  }

  /**
   * The map of every time in `MAP_TIMES`, for a zoom that waits for nothing. Every
   * write but the log of a read ends what is kept, so nothing that is deleted or
   * ended since is in it. Two requests at a time share the work.
   */
  async levels(): Promise<MapLevels> {
    const { content } = this.window.versions();
    const kept = this.levelsKept;
    const age = kept ? Date.now() - kept.at : NaN;
    if (kept?.content === content && age >= 0 && age < LEVELS_MS) return kept.answer;
    this.levelsWork ??= this.workOutLevels().finally(() => (this.levelsWork = null));
    return this.levelsWork;
  }

  /**
   * The same for the hits of a search alone, those that `searchStashes` lists. Not
   * kept: each word that is typed asks for another one. One is worked out after the
   * other, so that many at a time do not hold up everything else; who asks for the
   * same meanwhile shares it.
   */
  levelsOf(query: string, tag?: string): Promise<MapLevels> {
    const key = JSON.stringify([query, tag]);
    const known = this.searches.get(key);
    if (known) return known;
    const work = this.lastSearch
      .then(() => this.workOutLevelsOf(query, tag))
      .finally(() => this.searches.delete(key));
    this.searches.set(key, work);
    this.lastSearch = work.catch(() => {});
    return work;
  }

  private async workOutLevelsOf(query: string, tag?: string): Promise<MapLevels> {
    let found: (SearchHits & { content: string }) | undefined;
    // Searches again when something was written since.
    const find = () => {
      const { content } = this.window.versions();
      if (found?.content === content) return found;
      return (found = { content, ...this.stashes.searchHits(query, { tag }) });
    };
    // Others first: the one before has just taken its time.
    await new Promise(setImmediate);
    for (const _step of prepareLevels(this, find)) await new Promise(setImmediate);
    return buildLevels(this, this.since(), find);
  }

  private async workOutLevels(): Promise<MapLevels> {
    // A write in between ends it early; then the rest is done in one go below.
    for (const _step of prepareLevels(this)) await new Promise(setImmediate);
    const { content } = this.window.versions();
    const answer = buildLevels(this, this.since());
    this.levelsKept = { content, at: Date.now(), answer };
    return answer;
  }

  activity(days: number): Activity {
    return readActivity(this, days);
  }

  seen(): string | null {
    return this.changes.seen();
  }

  setSeen(until: string | null): string | null {
    return this.changes.setSeen(until);
  }

  /** The given date, else "seen until", else the last days. */
  since(iso?: string): string {
    return iso ?? defaultSince(this.db);
  }

  private attempt<T>(what: string, fallback: T, work: () => T): T {
    try {
      return work();
    } catch (err) {
      console.error(`[knowledge] ${what} failed:`, err);
      return fallback;
    }
  }
}
