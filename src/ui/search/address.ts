import { useSyncExternalStore } from 'react';
import { getHere, replace, run, subscribe } from '../app/nav';
import type { SearchRoute } from '../app/route';
import type { Setting } from '../app/setting';

/**
 * View, tag and time of a search stand in its address, so a reload, a link and
 * Back lead to the same. A change makes no entry, and keeps all the rest.
 */
export function change(
  more: Partial<Pick<SearchRoute, 'view' | 'tag' | 'days'>>,
  options?: { soon?: boolean },
): void {
  // Decided when it runs: the zoom tells its time a moment after the wheel, and by
  // then a step back may be on its way.
  run(() => {
    const { route } = getHere();
    if (route.screen === 'search') replace({ ...route, ...more }, options);
  });
}

const span = (): string => {
  const { route } = getHere();
  return (route.screen === 'search' && route.days) || 'all';
};
/** The time the map of a search looks at: at first all of it. The one of the start page is its own. */
export const searchTime: Setting<string> = {
  get: span,
  // The wheel runs through many of them.
  set: (value) => change({ days: value === 'all' ? '' : value }, { soon: true }),
  use: () => useSyncExternalStore(subscribe, span),
};
