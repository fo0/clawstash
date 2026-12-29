import { boxOf, COLUMNS, FOOT_LINE, type Box, type Point } from './layout';
import type { Plan } from './plan';

/** Where the arrow keys lead. Pure. */

/** Something the arrow keys reach: a sign, a name on it, or a name at the foot. */
export interface Spot extends Box {
  key: string;
  /** The sign this name hangs on. */
  of?: string;
  /** Line at the foot. */
  row?: number;
  /** Where its column is, if it stands at the edge of a wide one and not in the middle. */
  middle?: number;
}
export type Direction = 'Up' | 'Down' | 'Left' | 'Right';

/** Space above the first line at the foot, as in map.css. */
const FOOT_TOP = 9;

export function spotsOf({ frame, signs, foot }: Plan): Spot[] {
  const line = frame.small.line;
  const names = signs.flatMap(({ sign, look, box }) =>
    look.leaves.flatMap((row, at) =>
      row.flatMap(({ stash, x, width }): Spot[] => {
        if (!stash) return [];
        const [left, top] = [box.x + look.leavesLeft + x, box.y + look.leavesTop + at * line];
        return [{ key: stash.id, of: sign.id, x: left, y: top, w: width, h: line }];
      }),
    ),
  );
  const below = foot.flatMap((items, row) => {
    const place = { row, y: frame.foot.y + FOOT_TOP + row * FOOT_LINE, h: FOOT_LINE };
    return items
      .filter(({ key }) => key !== 'title')
      .map(({ key, x, width }): Spot => ({ ...place, key, x: frame.edge + x, w: width }));
  });
  // In two columns a short sign and a long one below it have middles far apart.
  const middle = (cell: number) =>
    frame.columns === COLUMNS
      ? undefined
      : boxOf(frame, cell, frame.most.w, 0).x + frame.most.w / 2;
  return [
    ...signs.map(({ sign, box }) => ({ key: sign.id, ...box, middle: middle(sign.cell) })),
    ...names,
    ...below,
  ];
}

const middleOf = ({ x, y, w, h, middle = x + w / 2 }: Spot): Point => ({ x: middle, y: y + h / 2 });

/**
 * The nearest one in a direction. A sign leads down into the names that hang on
 * it, those lead to each other, up to their sign, and on from there.
 */
export function nextSpot(spots: readonly Spot[], key: string, direction: Direction): string {
  const at = spots.find((spot) => spot.key === key);
  if (!at) return spots[0]?.key ?? '';
  if (at.of) {
    const kin = spots.filter((spot) => spot.of === at.of);
    const index = kin.indexOf(at);
    if (direction === 'Up') return at.of;
    const beside = direction === 'Left' ? index - 1 : direction === 'Right' ? index + 1 : -1;
    if (kin[beside]) return kin[beside].key;
  } else if (direction === 'Down') {
    const child = spots.find((spot) => spot.of === at.key);
    if (child) return child.key;
  }

  const base = spots.find((spot) => spot.key === at.of) ?? at;
  const flat = direction === 'Left' || direction === 'Right';
  const sign = direction === 'Up' || direction === 'Left' ? -1 : 1;
  const from = middleOf(base);
  let best = '';
  let bestCost = Infinity;
  for (const spot of spots) {
    if (spot === at || spot === base || spot.of) continue;
    // Sideways a line of names is left only at its ends, and never by accident.
    if (flat && spot.row !== base.row) continue;
    const to = middleOf(spot);
    const along = (flat ? to.x - from.x : to.y - from.y) * sign;
    const across = Math.abs(flat ? to.y - from.y : to.x - from.x);
    const reachable = across <= along * 2.6 || (!flat && spot.row !== undefined);
    if (along < 4 || !reachable) continue;
    const cost = along + across * (flat ? 1.6 : 1.2);
    if (cost < bestCost) [best, bestCost] = [spot.key, cost];
  }
  return best;
}
