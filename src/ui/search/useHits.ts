import { useMemo, useState } from 'react';
import { api } from '../../api';
import type { MapLevels } from '../../knowledge-types';
import { useLoad } from '../app/useLoad';
import { overviewsOf } from '../map/levels';
import { levelOf, LEVELS, SPANS } from '../map/span';
import { useKept, useUntilReady } from '../map/useKept';
import { searchTime } from './address';
import { PAUSE_MS } from './useSearch';
import { useSettled } from './useSettled';

/** The map of a search at every time, with what it answers. */
interface MapHits {
  query: string;
  tag: string;
  all: MapLevels;
}

const ask = async (query: string, tag: string): Promise<MapHits> => ({
  ...{ query, tag },
  all: await api.getMapLevels({ search: query, tag: tag || undefined }),
});

/**
 * The hits as the map shows them, level by level, in one answer. As in the list
 * every search has an answer of its own, and the one before stays, busy, until
 * the next is there; when that fails, it goes.
 */
export function useHits(typed: string, tag: string) {
  const query = useSettled(typed, PAUSE_MS);
  // Below `LEVELS`: what renews the map of the store renews this one.
  const key = `${LEVELS}/${JSON.stringify([tag, query])}`;
  const { data, error, busy, reload } = useLoad(key, () => ask(query, tag));
  useUntilReady(data?.all, error, reload);

  const [held, setHeld] = useState<MapHits>();
  if (data && held !== data) setHeld(data);
  const failed = data || busy ? undefined : error;
  // For good: it does not come back while one tries again.
  if (failed && held) setHeld(undefined);
  const hits = data ?? held;

  const overviews = useMemo(() => {
    const each = hits && overviewsOf(hits.all);
    return SPANS.map((_, level) => each?.[level]);
  }, [hits]);
  const byLevel = useKept(overviews);
  const span = searchTime.use();
  return {
    /** What is answered; the search before it as long as that is shown. */
    hits,
    shown: {
      byLevel,
      // Before it is ready there is one level only, whatever the time.
      here: byLevel[hits?.all.ready ? levelOf(span) : 0],
      isComing: !data || query !== typed,
      error: failed,
      reload,
    },
  };
}
