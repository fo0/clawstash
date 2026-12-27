import type { Tie } from '../../knowledge-types';
import type { Line } from './rules/placement';

/**
 * Which stashes are main stashes, and which one another stash hangs on. Pure:
 * the store hands in reads and shown ties.
 */

/** Strongest ties that count for the rank, and how much. */
export const RANKED_TIES = 8;
const TIE_SHARE = 1.5;
/**
 * What the best hit of a search counts for that: as much as five full ties. Of the
 * others the third power of how well they match counts: a word in passing has about
 * half the bm25() of one in the name, which a few ties would make up for, while
 * between hits that match about equally well ties and reads still decide.
 */
const MATCH_SHARE = 5 * TIE_SHARE;

/**
 * A stash that hangs on a main stash with weight 1 counts this much less, and a
 * tie to it as good as nothing. Between equal ones what is left decides.
 */
const LEAF_LOSS = 0.5;
const TIE_LOSS = 0.9;
/** To take the place of a main stash one must add more, by this share of its rank. */
const SWAP_MARGIN = 0.25;

/** Weakest tie by which a stash hangs on a main stash. */
const LEAF_WEIGHT = 0.2;
/** Weakest tie between two main stashes that is a line on the map. */
export const LINE_WEIGHT = 0.25;

/** A stash with what decides its place. */
export interface Ranked {
  id: string;
  /** What it counts by itself: reads and ties, in a search also how well it matches. */
  rank: number;
  /** Weight of its ties by stash, the strongest first. */
  near: ReadonlyMap<string, number>;
}

/** What a tie counts by. */
type RankedTie = Pick<Tie, 'id' | 'weight'> & { ended?: boolean };

/**
 * Ties to ended stashes do not count: nothing of them is seen on the map. `match`
 * is how well a hit of a search matches, 1 for the best one.
 */
export function rankOf(id: string, reads = 0, ties: readonly RankedTie[] = [], match = 0): Ranked {
  const near = ties
    .filter(({ ended }) => !ended)
    .sort((a, b) => b.weight - a.weight)
    .map((tie): [string, number] => [tie.id, tie.weight]);
  const sum = near.slice(0, RANKED_TIES).reduce((total, [, weight]) => total + weight, 0);
  const rank = Math.log2(1 + reads) + TIE_SHARE * sum + MATCH_SHARE * match ** 3;
  return { id, rank, near: new Map(near) };
}

export function byRank(a: Ranked, b: Ranked): number {
  return b.rank - a.rank || compareIds(a.id, b.id);
}

/**
 * Up to `room` more main stashes beside those in `mains`; `ranking` is sorted.
 * Each is the one that adds most to those before it, so a stash that ties others
 * together comes before them, and they hang on it.
 */
export function pickMains(
  ranking: readonly Ranked[],
  mains: readonly Ranked[],
  room: number,
): Ranked[] {
  const picked: Ranked[] = [];
  while (picked.length < room) {
    const best = bestBeside(ranking, [...mains, ...picked]);
    if (!best) break;
    picked.push(best.stash);
  }
  return picked;
}

/** The main stash that adds least and one that adds clearly more, if there is one. */
export function swapFor(
  ranking: readonly Ranked[],
  mains: readonly Ranked[],
): { leaves: Ranked; comes: Ranked } | null {
  const [least] = mains
    .map((stash) => {
      const others = mains.filter((main) => main !== stash);
      return { stash, others, gain: gainOf(stash, coveredBy(others)) };
    })
    .sort((a, b) => a.gain - b.gain || byRank(b.stash, a.stash));
  const best = least && bestBeside(ranking, least.others);
  if (!best || best.gain <= least.gain) return null;
  if (best.gain < least.gain + SWAP_MARGIN * least.stash.rank) return null;
  return { leaves: least.stash, comes: best.stash };
}

/** The stash that adds most to `mains`; of equal ones the first in `ranking`. */
function bestBeside(
  ranking: readonly Ranked[],
  mains: readonly Ranked[],
): { stash: Ranked; gain: number } | null {
  const covered = coveredBy(mains);
  const taken = new Set(mains.map(({ id }) => id));
  let best: { stash: Ranked; gain: number } | null = null;
  for (const stash of ranking) {
    // None adds more than its rank.
    if (best && stash.rank <= best.gain) break;
    if (taken.has(stash.id)) continue;
    const gain = gainOf(stash, covered);
    if (!best || gain > best.gain) best = { stash, gain };
  }
  return best;
}

/** The strongest tie of each stash to one of `mains`; a main stash has all of itself. */
function coveredBy(mains: readonly Ranked[]): Map<string, number> {
  const covered = new Map<string, number>();
  for (const { id, near } of mains) {
    covered.set(id, 1);
    for (const [other, weight] of near) {
      covered.set(other, Math.max(weight, covered.get(other) ?? 0));
    }
  }
  return covered;
}

/**
 * What a stash adds to main stashes that others hang on already: a tie counts as
 * far as it is stronger than the one the other stash hangs on.
 */
function gainOf({ id, rank, near }: Ranked, covered: ReadonlyMap<string, number>): number {
  let lost = 0;
  let ties = 0;
  // Asked for every stash and each place on the map: no copy of all its ties.
  for (const [other, weight] of near) {
    if (ties++ === RANKED_TIES) break;
    lost += Math.min(covered.get(other) ?? 0, TIE_LOSS * weight);
  }
  return (rank - TIE_SHARE * lost) * (1 - LEAF_LOSS * (covered.get(id) ?? 0));
}

/** Lines between signs by their index; a sign whose stash is unknown has none. */
export function linesBetween(signs: readonly (Ranked | undefined)[]): Line[] {
  const lines: Line[] = [];
  signs.forEach((from, a) => {
    for (let b = a + 1; from && b < signs.length; b++) {
      const weight = from.near.get(signs[b]?.id ?? '');
      if (weight !== undefined && weight >= LINE_WEIGHT) lines.push([a, b, weight]);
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
