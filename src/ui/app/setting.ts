import { useSyncExternalStore } from 'react';

/**
 * A choice that belongs to this browser (theme, start view): kept in
 * localStorage, the same everywhere on the page, also after another tab
 * changed it.
 *
 *     const theme = setting('clawstash_theme', ['system', 'dark', 'light']);
 *     const value = theme.use();   // in a component; the first value is the default
 *     theme.set('dark');
 *
 * Where the order of the values means something, the default is named.
 */
export interface Setting<T extends string> {
  get: () => T;
  set: (value: T) => void;
  use: () => T;
}

const EVENT = 'clawstash-setting';

export function setting<T extends string>(
  key: string,
  values: readonly [T, ...T[]],
  normal: T = values[0],
): Setting<T> {
  // Storage can be off (private window): the choice then lives until reload.
  let kept: T | null = null;
  const get = (): T => {
    let raw: string | null = kept;
    try {
      raw = localStorage.getItem(key) ?? kept;
    } catch {
      // Keep what this page knows.
    }
    return values.find((value) => value === raw) ?? normal;
  };
  const subscribe = (tell: () => void) => {
    window.addEventListener(EVENT, tell);
    window.addEventListener('storage', tell);
    return () => {
      window.removeEventListener(EVENT, tell);
      window.removeEventListener('storage', tell);
    };
  };
  return {
    get,
    set: (value) => {
      kept = value;
      try {
        localStorage.setItem(key, value);
      } catch {
        // See above.
      }
      window.dispatchEvent(new Event(EVENT));
    },
    use: () => useSyncExternalStore(subscribe, get, () => normal),
  };
}
