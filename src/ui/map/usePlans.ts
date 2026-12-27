import { startTransition, useEffect, useMemo, useState } from 'react';
import type { Frame } from './layout';
import type { MapData } from './model';
import { planOf, type Plan } from './plan';
import type { Shown } from './useOverview';
import type { Measure } from './words';

/** Work in one go, so that a hand on the wheel or a key gets its frame. */
const SLICE_MS = 8;

type Plans = readonly (Plan | undefined)[];

/**
 * The picture of every level. The one at `level` is worked out at once, the
 * others in short steps between which the browser goes on, and they come all
 * together. As long as nothing in it changes it stays the same array.
 */
export function usePlans(
  byLevel: readonly (Shown | undefined)[],
  level: number,
  frame: Frame,
  measure: Measure,
): Plans {
  const planner = useMemo(() => {
    const known = new WeakMap<MapData, Plan>();
    return (data: MapData): Plan => {
      const plan = known.get(data) ?? planOf(data, frame, measure);
      known.set(data, plan);
      return plan;
    };
  }, [frame, measure]);

  const [whole, setWhole] = useState<{ by: typeof planner; plans: Plans }>();
  useEffect(() => {
    const plans: (Plan | undefined)[] = [];
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const start = performance.now();
      while (plans.length < byLevel.length && performance.now() - start < SLICE_MS) {
        const next = byLevel[plans.length];
        plans.push(next && planner(next.data));
      }
      if (plans.length < byLevel.length) {
        timer = setTimeout(step);
        return;
      }
      // To draw them all is more than a frame has room for.
      startTransition(() =>
        setWhole((old) => {
          const isSame = old?.by === planner && old.plans.every((it, at) => it === plans[at]);
          return isSame ? old : { by: planner, plans };
        }),
      );
    };
    if (byLevel.filter(Boolean).length > 1) timer = setTimeout(step);
    return () => clearTimeout(timer);
  }, [byLevel, planner]);

  const data = byLevel[level]?.data;
  const alone = useMemo(
    () => byLevel.map((_, at) => (at === level && data ? planner(data) : undefined)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- its length never changes
    [data, level, planner],
  );
  return whole?.by === planner ? whole.plans : alone;
}
