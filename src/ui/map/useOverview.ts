import { useEffect, useMemo, useState } from 'react';
import type { MapLevels } from '../../knowledge-types';
import { useShown } from '../app/shown';
import { askAhead, peek, useLoad } from '../app/useLoad';
import { idle } from '../shared/part';
import { overviewsOf } from './levels';
import { askLevels, askOf, keyOf, levelOf, LEVELS, SPANS, spanSetting } from './span';
import { useKept, useUntilReady } from './useKept';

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

  const { data: answer, error, reload } = one;
  useUntilReady(levels ? undefined : answer, error, reload);

  const overviews = useMemo(() => {
    const each = levels && overviewsOf(levels);
    return SPANS.map((it, level) => (each ? each[level] : it === first ? answer : undefined));
  }, [levels, answer, first]);
  const byLevel = useKept(overviews);

  const here = byLevel[levelOf(span)];
  const lost = one.error && !answer ? one.error : all.busy ? undefined : all.error;
  const failed = here ? undefined : lost;
  return {
    byLevel,
    /** Of the time that is asked for; until that is there, of the one shown before. */
    here: here ?? (failed ? undefined : byLevel[levelOf(first)]),
    isComing: !here,
    error: failed,
    reload: ahead ? reloadAll : reload,
  };
}
