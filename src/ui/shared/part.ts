import { createElement, useEffect, useState, type ComponentType, type ReactNode } from 'react';

/**
 * A part of the screen in a chunk of its own, style sheet included; undefined
 * until it is there. Not `dynamic` of Next: React holds back what a fallback
 * stood for by up to 300 ms, once more for each one inside another.
 *
 *     const plane = part(() => import('./Plane'));
 *     const Plane = plane.use(!!size)?.Plane;
 *     plane.soon();                      asks for it before it is drawn
 *
 * `lazily` is the same as a component that draws nothing until it can:
 *
 *     const Content = lazily(() => import('../content/Content').then((it) => it.Content));
 */
export function part<T>(load: () => Promise<T>) {
  let loaded: T | undefined;
  const get = () => load().then((it) => (loaded = it));
  return {
    /** Asks for it early. A failure shows where the part is used. */
    soon: () => void get().catch(() => {}),
    /** `must`: the screen cannot do without it, so a failure is one of the screen. */
    use(wanted: boolean, must = true): T | undefined {
      const [, draw] = useState(0);
      const there = wanted ? loaded : undefined;
      const missing = wanted && !there;
      useEffect(() => {
        if (!missing) return;
        // Asked for in any case: it may have come after the drawing.
        get().then(
          () => draw((count) => count + 1),
          (error) => {
            if (must)
              draw(() => {
                throw error;
              });
          },
        );
      }, [missing, must]);
      return there;
    },
  };
}

export type Lazily<P> = ((props: P) => ReactNode) & { soon: () => void };

export function lazily<P extends object>(load: () => Promise<ComponentType<P>>): Lazily<P> {
  const it = part(load);
  function Lazily(props: P) {
    const There = it.use(true);
    return There ? createElement(There, props) : null;
  }
  return Object.assign(Lazily, { soon: it.soon });
}
