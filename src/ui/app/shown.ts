import { useSyncExternalStore } from 'react';

/**
 * False until the first screen has shown its content. Code for a later moment
 * waits for it: before, it only takes the line and the processor from what the
 * reader waits for.
 *
 *     const closer = closerPart.use(useShown(), false);
 */
let shown = false;
/** So that it is on the screen and answers before anything else begins. */
const REST_MS = 200;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const isShown = () => shown;
export const useShown = () => useSyncExternalStore(subscribe, isShown, isShown);

/** `Screen` says so with its content. */
export function markShown(): void {
  if (shown) return;
  setTimeout(() => {
    shown = true;
    listeners.forEach((listener) => listener());
  }, REST_MS);
}
