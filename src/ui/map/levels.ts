import type { MapLevel, MapLevels, Overview } from '../../knowledge-types';

/** Of a search it also says whether its hits have all words. */
export type MapOverview = Overview & Pick<MapLevels, 'match'>;

const NOTHING_YET: MapLevel = {
  ...{ window: null, mains: [], lines: [], homes: {} },
  loose: { items: [], more: 0 },
};

/**
 * The answer that holds every time, taken apart into what the server says of a
 * single one; as long as it is not ready, one that only counts. Pure.
 */
export function overviewsOf(all: MapLevels): MapOverview[] {
  const { names, signs, levels, ...store } = all;
  const each = all.ready ? levels : [NOTHING_YET];
  return each.map(({ window, mains, lines, loose, homes }) => ({
    ...store,
    window,
    changed: store.changed.map((stash) => ({ ...stash, main: homes[stash.id] ?? null })),
    mains: mains.map((main) => ({
      ...main,
      ...names[main.id],
      ...signs[main.id],
      leaves: main.leaves.map((leaf) => ({ ...leaf, ...names[leaf.id] })),
    })),
    lines,
    loose: { items: loose.items.map((id) => ({ id, ...names[id] })), more: loose.more },
    tags: [],
  }));
}
