import type { Overview } from '../../knowledge-types';
import { AUTO, AUTO_DAYS, daysOf, MAP_TIMES, type MapTime } from '../../map-days';
import { LINE_WEIGHT } from './map-rank';

/**
 * Which stashes the map holds at a time. A number of days asks for the date
 * alone; `auto` begins with what changed last and fills up with older ones.
 * Pure: the store hands in the ties.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Main stashes of `auto` that are there because they changed last: enough to find one's work again. */
const RECENT = 8;
/** And because they are tied to those. With `RECENT` that leaves some places to the rule of the map. */
const TIED = 6;
/** `auto` looks no further back for what is tied, and to fill the map well. */
const FAR_DAYS = 730;
/** With fewer stashes than this the map looks empty. */
const FULL = 40;
/** So many are there however old they are: one for each cell. */
const LEAST = 20;

/** A running stash and when it changed (`changedAtSql`). */
export interface Running {
  id: string;
  changed_at: string;
}

/** What the map holds at one time. */
export interface Look {
  window: NonNullable<Overview['window']>;
  /** Newest change first, as in the list that was handed in. */
  inside: string[];
  /** Main stashes whatever their rank, the most important first; none but with `auto`. */
  first: string[];
}

/** The shown ties of each of `ids`, also to ended stashes. */
export type TiesOf = (
  ids: readonly string[],
) => ReadonlyMap<string, readonly { id: string; weight: number }[]>;

const startOf = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
const idsSince = (running: readonly Running[], from: string) =>
  running.filter(({ changed_at }) => changed_at >= from).map(({ id }) => id);

/** The times that lead from the whole map to `time`, itself included. */
export function stepsTo(time: MapTime): MapTime[] {
  return [...MAP_TIMES.filter((wider) => daysOf(wider) > daysOf(time)), time];
}

/** `running` are all there are, newest change first. */
export function lookAt(
  running: readonly Running[],
  now: Date,
  time: MapTime,
  tiesOf: TiesOf,
): Look {
  if (time === AUTO) return autoLook(running, now, tiesOf);
  const from = startOf(now, time);
  const inside = idsSince(running, from);
  return { window: { days: time, from, inside: inside.length }, inside, first: [] };
}

function autoLook(running: readonly Running[], now: Date, tiesOf: TiesOf): Look {
  const from = startOf(now, AUTO_DAYS);
  const notFar = idsSince(running, startOf(now, FAR_DAYS));
  const recent = running.slice(0, RECENT).map(({ id }) => id);
  const first = [...recent, ...tiedTo(recent, notFar, tiesOf)];

  const ids = new Set([...first, ...idsSince(running, from)]);
  const fill = (others: readonly string[], most: number) => {
    for (const id of others) {
      if (ids.size >= most) return;
      ids.add(id);
    }
  };
  if (ids.size < FULL) {
    const ties = [...tiesOf([...ids]).values()].flat();
    const tied = new Set(ties.map(({ id }) => id));
    fill(
      notFar.filter((id) => tied.has(id)),
      FULL,
    );
    fill(notFar, FULL);
  }
  fill(
    running.map(({ id }) => id),
    LEAST,
  );

  const inside = running.filter(({ id }) => ids.has(id));
  const older = inside.filter(({ changed_at }) => changed_at < from).length;
  return {
    window: { days: AUTO_DAYS, from, inside: inside.length, older },
    inside: inside.map(({ id }) => id),
    first,
  };
}

/** Of `others` those with the strongest line to one of `recent`; of equal ones the newer first. */
function tiedTo(recent: readonly string[], others: readonly string[], tiesOf: TiesOf): string[] {
  const strongest = new Map<string, number>();
  for (const { id, weight } of [...tiesOf(recent).values()].flat()) {
    if (weight >= LINE_WEIGHT) strongest.set(id, Math.max(weight, strongest.get(id) ?? 0));
  }
  return others
    .filter((id) => strongest.has(id) && !recent.includes(id))
    .sort((a, b) => strongest.get(b)! - strongest.get(a)!)
    .slice(0, TIED);
}
