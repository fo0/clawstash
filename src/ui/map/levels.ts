import type { MapLevels, Overview } from '../../knowledge-types';

/** The answer that holds every time, taken apart into what the server says of a single one. Pure. */
export function overviewsOf(all: MapLevels): Overview[] {
  const { names, signs, levels, ...store } = all;
  return levels.map(({ window, mains, lines, loose, homes }) => ({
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
