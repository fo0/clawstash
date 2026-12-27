import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapLevels, Overview } from '../../knowledge-types';
import { useShown } from '../app/shown';
import { askAhead, peek, useLoad } from '../app/useLoad';
import { idle } from '../shared/part';
import { overviewsOf } from './levels';
import { mapData, type MapData } from './model';
import { askLevels, askOf, keyOf, levelOf, LEVELS, SPANS, spanSetting } from './span';

/** While the server builds the map: 2, 4, then every 8 seconds. */
const FIRST_WAIT_MS = 2000;
const LAST_WAIT_MS = 8000;

/** What the map shows at one level. */
export interface Shown {
  overview: Overview;
  data: MapData;
}

/**
 * What the map shows, level by level. The first screen asks for the time it
 * shows and for no more; all the others come in one answer once it stands, so a
 * zoom has them before it needs them. A hand that is faster asks at once.
 */
export function useOverview() {
  const span = spanSetting.use();
  const [first] = useState(span);
  const [ahead, setAhead] = useState(() => !!peek<MapLevels>(LEVELS)?.ready);
  const all = useLoad(ahead ? LEVELS : null, askLevels);
  const levels = all.data?.ready ? all.data : undefined;
  const one = useLoad(levels ? null : keyOf(first), askOf(first));
  const isReady = !!one.data?.ready && one.data.total > 0;
  const isAway = isReady && span !== first;

  const shown = useShown();
  useEffect(() => {
    if (!isReady || ahead) return;
    if (isAway) return setAhead(true);
    if (!shown) return;
    let gone = false;
    const ask = async () => {
      const levels = await askLevels();
      if (!gone) setAhead(true);
      return levels;
    };
    // Nobody waits for it yet: a failure is told when somebody does.
    void idle().then(() => gone || askAhead(LEVELS, ask));
    return () => void (gone = true);
  }, [isReady, isAway, ahead, shown]);

  // An import took the map away, and now it is there again.
  const isBack = isReady && !one.busy && all.data?.ready === false && !all.busy;
  const reloadAll = all.reload;
  useEffect(() => {
    if (isBack) reloadAll();
  }, [isBack, reloadAll]);

  const tries = useRef(0);
  const { data: answer, error, reload } = one;
  const waiting = !levels && answer?.ready === false;
  useEffect(() => {
    if (!waiting) {
      tries.current = 0;
      return;
    }
    const wait = Math.min(LAST_WAIT_MS, FIRST_WAIT_MS * 2 ** tries.current++);
    const timer = setTimeout(reload, wait);
    return () => clearTimeout(timer);
  }, [waiting, answer, error, reload]);

  // Asked again whenever the window gets the focus. What says the same stays the
  // same object, so nothing is worked out or drawn anew.
  const kept = useRef(new Map<string, { text: string; data: MapData }>());
  const each = useMemo(() => levels && overviewsOf(levels), [levels]);
  const byLevel = useMemo(
    () =>
      SPANS.map((it, level): Shown | undefined => {
        const overview = each ? each[level] : it === first ? answer : undefined;
        if (!overview) return undefined;
        const data = mapData(overview);
        const text = JSON.stringify(data);
        const old = kept.current.get(it);
        if (old?.text === text) return { overview, data: old.data };
        kept.current.set(it, { text, data });
        return { overview, data };
      }),
    [each, answer, first],
  );

  const here = byLevel[levelOf(span)];
  const lost = one.error && !answer ? one.error : all.busy ? undefined : all.error;
  const failed = here ? undefined : lost;
  return {
    span,
    byLevel,
    /** Of the time that is asked for; until that is there, of the one shown before. */
    here: here ?? (failed ? undefined : byLevel[levelOf(first)]),
    isComing: !here,
    error: failed,
    reload: ahead ? reloadAll : reload,
  };
}
