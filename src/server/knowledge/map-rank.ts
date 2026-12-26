import type { Tie } from '../../knowledge-types';
import type { Line } from './rules/placement';

/**
 * Which stashes are main stashes, and which one another stash hangs on. Pure:
 * the store hands in reads and shown ties.
 */

/** Strongest ties that count for the rank, and how much. */
const RANKED_TIES = 8;
const TIE_SHARE = 1.5;

/** The highest ranks that are main stashes whatever they are tied to. */
const ALWAYS_MAIN = 10;
/** Below them, a stash tied this closely to a main stash hangs on it instead. */
const CLOSE_WEIGHT = 0.65;
/** A stash must rank this much above a main stash to take its place. */
const SWAP_MARGIN = 1.25;

/** Weakest tie by which a stash hangs on a main stash. */
const LEAF_WEIGHT = 0.2;
/** Weakest tie between two main stashes that is a line on the map. */
export const LINE_WEIGHT = 0.25;

/** A stash with what decides its place. */
export interface Ranked {
  id: string;
  rank: number;
  /** Weight of the ties that can matter between two main stashes, by stash. */
  near: ReadonlyMap<string, number>;
}

export function rankOf(id: string, reads = 0, ties: readonly Tie[] = []): Ranked {
  const strongest = ties
    .map(({ weight }) => weight)
    .sort((a, b) => b - a)
    .slice(0, RANKED_TIES);
  const sum = strongest.reduce((total, weight) => total + weight, 0);
  const near = ties.filter(({ weight }) => weight >= LINE_WEIGHT);
  return {
    id,
    rank: Math.log2(1 + reads) + TIE_SHARE * sum,
    near: new Map(near.map((tie) => [tie.id, tie.weight])),
  };
}

export function byRank(a: Ranked, b: Ranked): number {
  return b.rank - a.rank || compareIds(a.id, b.id);
}

/** Up to `room` more main stashes beside those in `mains`; `ranking` is sorted. */
export function pickMains(
  ranking: readonly Ranked[],
  mains: readonly Ranked[],
  room: number,
): Ranked[] {
  const taken = new Set(mains.map(({ id }) => id));
  const picked: Ranked[] = [];
  for (const [i, stash] of ranking.entries()) {
    if (picked.length >= room) break;
    if (taken.has(stash.id) || !canBeMain(stash, i, taken)) continue;
    taken.add(stash.id);
    picked.push(stash);
  }
  return picked;
}

/** The weakest main stash and one that ranks far enough above it, if there is one. */
export function swapFor(
  ranking: readonly Ranked[],
  mains: readonly Ranked[],
): { leaves: Ranked; comes: Ranked } | null {
  const leaves = [...mains].sort(byRank).at(-1);
  if (!leaves) return null;
  const [comes] = pickMains(
    ranking,
    mains.filter((main) => main !== leaves),
    1,
  );
  if (!comes || comes.rank <= leaves.rank || comes.rank < leaves.rank * SWAP_MARGIN) return null;
  return { leaves, comes };
}

function canBeMain(stash: Ranked, position: number, mains: ReadonlySet<string>): boolean {
  if (position < ALWAYS_MAIN) return true;
  return ![...stash.near].some(([id, weight]) => weight >= CLOSE_WEIGHT && mains.has(id));
}

/** Lines between signs by their index; a sign whose stash is unknown has none. */
export function linesBetween(signs: readonly (Ranked | undefined)[]): Line[] {
  const lines: Line[] = [];
  signs.forEach((from, a) => {
    for (let b = a + 1; from && b < signs.length; b++) {
      const weight = from.near.get(signs[b]?.id ?? '');
      if (weight !== undefined) lines.push([a, b, weight]);
    }
  });
  return lines;
}

/** A stash another one may hang on. */
export interface Home {
  id: string;
  /** An agent said "part of" it. */
  isPart: boolean;
  isMain: boolean;
  weight: number;
}

export function canBeHome({ isPart, isMain, weight }: Home): boolean {
  return isPart || (isMain && weight >= LEAF_WEIGHT);
}

/** The closest first: the word of an agent, there a main stash, then the strongest tie. */
export function byCloseness(a: Home, b: Home): number {
  return (
    Number(b.isPart) - Number(a.isPart) ||
    Number(b.isMain) - Number(a.isMain) ||
    b.weight - a.weight ||
    compareIds(a.id, b.id)
  );
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
