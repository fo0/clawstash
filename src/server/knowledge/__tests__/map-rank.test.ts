import { describe, expect, it } from 'vitest';
import type { Tie } from '../../../knowledge-types';
import {
  byCloseness,
  byRank,
  canBeHome,
  linesBetween,
  pickMains,
  rankOf,
  swapFor,
  type Ranked,
} from '../map-rank';

const tie = (id: string, weight: number) => ({ id, weight }) as Tie;
const stash = (id: string, rank: number, near: Record<string, number> = {}): Ranked => ({
  id,
  rank,
  near: new Map(Object.entries(near)),
});
const ids = (list: Ranked[]) => list.map(({ id }) => id).join(' ');
/** Stashes with their reads and the ties between them, sorted by rank. */
const ranked = (reads: Record<string, number>, ties: [string, string, number][]) =>
  Object.entries(reads)
    .map(([id, count]) => {
      const own = ties.flatMap(([a, b, weight]) =>
        a === id ? [tie(b, weight)] : b === id ? [tie(a, weight)] : [],
      );
      return rankOf(id, count, own);
    })
    .sort(byRank);

describe('rankOf', () => {
  it('counts reads by their logarithm and the eight strongest ties', () => {
    expect(rankOf('a').rank).toBe(0);
    expect(rankOf('a', 7).rank).toBe(3);
    const ties = [tie('weak', 0.1), ...Array.from({ length: 8 }, (_, i) => tie(`t${i}`, 0.5))];
    expect(rankOf('a', 1, ties).rank).toBeCloseTo(1 + 1.5 * 4);
  });

  it('counts no tie to an ended stash', () => {
    const ties = [tie('a', 0.5), { ...tie('b', 1), ended: true }];
    expect(rankOf('c', 0, ties)).toEqual(rankOf('c', 0, [tie('a', 0.5)]));
  });

  it('sorts by rank, then by ID', () => {
    expect(ids([stash('c', 1), stash('b', 1), stash('a', 0)].sort(byRank))).toBe('b c a');
  });
});

describe('pickMains', () => {
  const ten = Array.from({ length: 10 }, (_, i) => stash(`m${i}`, 100 - i, { m0: 0.9 }));

  /** A hub with its parts, all alike, and two other subjects. */
  const parts = ['p1', 'p2', 'p3', 'p4'];
  const cluster = (reads: Record<string, number> = {}) =>
    ranked({ hub: 0, p1: 0, p2: 0, p3: 0, p4: 0, a: 0, b: 0, alone: 1, ...reads }, [
      ...parts.map((id): [string, string, number] => ['hub', id, 0.6]),
      ...parts.flatMap((a, i) =>
        parts.slice(i + 1).map((b): [string, string, number] => [a, b, 0.5]),
      ),
      ['a', 'b', 0.3],
    ]);

  it('takes the stash that ties others together, and other subjects before its parts', () => {
    // By rank alone the parts come right after the hub.
    expect(ids(cluster().slice(0, 5))).toBe('hub p1 p2 p3 p4');
    expect(ids(pickMains(cluster(), [], 3))).toBe('hub alone a');
  });

  it('takes a part before another subject only when it is read far more', () => {
    expect(ids(pickMains(cluster({ hub: 7, p1: 1 }), [], 2))).toBe('hub alone');
    expect(ids(pickMains(cluster({ hub: 7, p1: 7 }), [], 2))).toBe('hub p1');
  });

  it('looks at the main stashes that are there', () => {
    const ranking = cluster();
    const hub = ranking.filter(({ id }) => id === 'hub');
    expect(ids(pickMains(ranking, hub, 2))).toBe('alone a');
  });

  it('fills the room with parts, of equal ones by ID', () => {
    expect(ids(pickMains(cluster(), [], 20))).toBe('hub alone a p1 p2 p3 p4 b');
  });

  it('leaves out what is there and stops when there is no more room', () => {
    expect(ids(pickMains(ten, [ten[0], ten[2]], 2))).toBe('m1 m3');
    expect(pickMains(ten, [], 0)).toEqual([]);
  });
});

describe('swapFor', () => {
  const mains = [stash('a', 8), stash('b', 4)];
  const swap = (...others: Ranked[]) => {
    const found = swapFor([...mains, ...others].sort(byRank), mains);
    return found && `${found.leaves.id} ${found.comes.id}`;
  };

  it('asks for a quarter more than the weakest main stash has', () => {
    expect(swap(stash('c', 4.99))).toBeNull();
    expect(swap(stash('d', 4.5), stash('c', 5))).toBe('b c');
    expect(swap()).toBeNull();
    expect(swapFor([], [])).toBeNull();
  });

  it('lets the one go that adds least, not the one that ranks lowest', () => {
    const ranking = ranked({ hub: 3, part: 3, lone: 5, other: 14 }, [['hub', 'part', 0.9]]);
    expect(ids(ranking)).toBe('other hub part lone');
    const swapped = swapFor(
      ranking,
      ranking.filter(({ id }) => id !== 'other'),
    );
    expect(swapped).toMatchObject({ leaves: { id: 'part' }, comes: { id: 'other' } });
  });

  it('does not swap one without any rank for another', () => {
    const zero = [stash('a', 0)];
    expect(swapFor([zero[0], stash('b', 0)], zero)).toBeNull();
  });
});

describe('linesBetween', () => {
  it('joins the signs by index, from weight 0.25', () => {
    const a = rankOf('a', 0, [tie('b', 0.25), tie('c', 0.24), tie('d', 0.9)]);
    expect(linesBetween([undefined, a, rankOf('c'), rankOf('b')])).toEqual([[1, 3, 0.25]]);
  });
});

describe('homes', () => {
  const home = { id: 'x', isPart: false, isMain: true, weight: 0.5 };

  it('are main stashes from weight 0.2 and whatever an agent says', () => {
    expect(canBeHome({ ...home, weight: 0.2 })).toBe(true);
    expect(canBeHome({ ...home, weight: 0.19 })).toBe(false);
    expect(canBeHome({ ...home, isMain: false })).toBe(false);
    expect(canBeHome({ ...home, isMain: false, isPart: true })).toBe(true);
  });

  it('sort by the word of an agent, main stash, weight, ID', () => {
    const sorted = [
      { ...home, id: 'part of a main stash', isPart: true, weight: 0.1 },
      { ...home, id: 'part of another', isPart: true, isMain: false },
      { ...home, id: 'strong', weight: 0.6 },
      { ...home, id: 'a' },
      { ...home, id: 'b' },
    ];
    expect([...sorted].reverse().sort(byCloseness)).toEqual(sorted);
  });
});
