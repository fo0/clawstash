import type { ChangedStash, MapLine, Overview } from '../../knowledge-types';

/**
 * The overview as the map shows it: a changed stash stands where it belongs,
 * on its own sign, first among the names of the sign it hangs on, or first at
 * the foot. While the map looks at a time only (`span.ts`), a change from before
 * it is left out, unless the map holds the stash all the same (`auto`). Pure.
 */

/** A stash shown by its name only. */
export interface Small {
  id: string;
  sign: string;
  name: string;
  change?: ChangedStash;
}
export interface SignData extends Small {
  cell: number;
  size: 1 | 2 | 3;
  state: string;
  updated: string;
  /** Nobody wrote the state; it is the first sentence of the page. */
  weak: boolean;
  leaves: Small[];
  /** Running ones beyond `leaves`, and whether one of them changed. */
  more: number;
  moreChanged: boolean;
  ended: number;
}
export interface MapData {
  signs: SignData[];
  lines: MapLine[];
  foot: { items: Small[]; more: number; ended: number };
  /** What changed since "seen until", as far back as the map looks. */
  news: ChangedStash[];
}

/** Names on a sign. */
const LEAVES = 5;

export function mapData(overview: Overview): MapData {
  const { mains, loose, lines, window } = overview;
  const from = window ? Date.parse(window.from) : 0;
  const onMap = new Set(mains.map(({ id }) => id));
  const named = new Set([...onMap, ...loose.items.map(({ id }) => id)]);
  // One that hangs on a main stash names it.
  const isHeld = ({ id, main }: ChangedStash) =>
    named.has(id) || (main !== null && onMap.has(main));
  const changed = overview.changed.filter((change) => {
    if (!window || Date.parse(change.at) >= from) return true;
    return window.older !== undefined && isHeld(change);
  });
  const changes = new Map(changed.map((change) => [change.id, change]));
  const small = ({ id, sign, name }: Small): Small => ({ id, sign, name, change: changes.get(id) });

  const signs = [...mains]
    .sort((a, b) => a.cell - b.cell)
    .map((main): SignData => {
      const running = main.leaves.length + main.more;
      const hot = changed.filter((change) => change.main === main.id).map(small);
      const hotIds = new Set(hot.map(({ id }) => id));
      const calm = main.leaves.filter(({ id }) => !hotIds.has(id)).map(small);
      const leaves = [...hot, ...calm].slice(0, LEAVES);
      return {
        ...small(main),
        cell: main.cell,
        size: main.size,
        state: main.state,
        updated: main.updated,
        weak: main.state_by !== 'agent',
        leaves,
        more: Math.max(0, running - leaves.length),
        moreChanged: hot.length > LEAVES,
        ended: main.ended,
      };
    });

  const hot = changed.filter(({ id, main }) => !onMap.has(id) && !(main && onMap.has(main)));
  const hotIds = new Set(hot.map(({ id }) => id));
  const calm = loose.items.filter(({ id }) => !hotIds.has(id));
  const below = mains.reduce((sum, { ended }) => sum + ended, 0);
  return {
    signs,
    lines,
    foot: {
      items: [...hot, ...calm].map(small),
      more: loose.more,
      // Known for the whole store only.
      ended: window ? 0 : Math.max(0, overview.ended - below),
    },
    news: changed,
  };
}
