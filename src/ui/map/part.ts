import { useEffect, useState } from 'react';

/**
 * A part of the screen in a chunk of its own; undefined until it is there. Not
 * `dynamic`: React holds back what a fallback stood for by up to 300 ms, once
 * more for each one inside another.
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
      useEffect(() => {
        if (!wanted || loaded) return;
        get().then(
          () => draw((count) => count + 1),
          (error) => {
            if (must)
              draw(() => {
                throw error;
              });
          },
        );
      }, [wanted, must]);
      return wanted ? loaded : undefined;
    },
  };
}
