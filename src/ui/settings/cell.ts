import { useSyncExternalStore } from 'react';
import { onForget } from '../app/useLoad';

/**
 * A value that tile, strip and page share and that outlives them, in memory
 * only. Signing out puts the first one back.
 *
 *     const period = cell(30);
 *     const days = period.use();   period.set(7);   period.get();
 */
export function cell<T>(first: T) {
  let value = first;
  const listeners = new Set<() => void>();
  const get = () => value;
  const set = (next: T) => {
    value = next;
    listeners.forEach((listener) => listener());
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  onForget(() => set(first));
  return { get, set, use: () => useSyncExternalStore(subscribe, get, get) };
}

/**
 * Work that goes on when the reader looks at something else meanwhile, and that
 * runs once however many buttons start it:
 *
 *     const run = job(async () => { … });     run.start();   const busy = run.useBusy();
 *
 * It tells its own errors; nobody may be there to catch them.
 */
export function job<A extends unknown[]>(work: (...args: A) => Promise<void>) {
  const busy = cell(false);
  return {
    useBusy: busy.use,
    start: async (...args: A) => {
      if (busy.get()) return;
      busy.set(true);
      try {
        await work(...args);
      } finally {
        busy.set(false);
      }
    },
  };
}

/** The words of an error, also of something else that was thrown. */
export const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
