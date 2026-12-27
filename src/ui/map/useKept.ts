import { useEffect, useMemo, useRef } from 'react';
import type { MapOverview } from './levels';
import { mapData, type MapData } from './model';

/** What the map shows at one level. */
export interface Shown {
  overview: MapOverview;
  data: MapData;
}

/**
 * The answers level by level, as the map shows them. They are asked for again
 * whenever the window gets the focus: what says the same stays the same object, so
 * nothing is worked out or drawn anew. `overviews` changes with an answer only.
 */
export function useKept(
  overviews: readonly (MapOverview | undefined)[],
): readonly (Shown | undefined)[] {
  const kept = useRef(new Map<number, { text: string; data: MapData }>());
  return useMemo(
    () =>
      overviews.map((overview, level): Shown | undefined => {
        if (!overview) return undefined;
        const data = mapData(overview);
        const text = JSON.stringify(data);
        const old = kept.current.get(level);
        if (old?.text === text) return { overview, data: old.data };
        kept.current.set(level, { text, data });
        return { overview, data };
      }),
    [overviews],
  );
}

/** While the server builds the map: 2, 4, then every 8 seconds. */
const FIRST_WAIT_MS = 2000;
const LAST_WAIT_MS = 8000;

/** Asks again as long as the answer is not ready. `answer`, `error`: the last ones. */
export function useUntilReady(
  answer: { ready: boolean } | undefined,
  error: Error | undefined,
  reload: () => void,
): void {
  const tries = useRef(0);
  const waiting = answer?.ready === false;
  useEffect(() => {
    if (!waiting) {
      tries.current = 0;
      return;
    }
    const wait = Math.min(LAST_WAIT_MS, FIRST_WAIT_MS * 2 ** tries.current++);
    const timer = setTimeout(reload, wait);
    return () => clearTimeout(timer);
  }, [waiting, answer, error, reload]);
}
