import { useEffect, useRef, useSyncExternalStore } from 'react';
import { go } from './nav';
import { to } from './route';

/**
 * Carries picked files or pasted text into the editor. Content never travels in
 * the address, so after a reload of `/new?as=file` there is nothing to take.
 *
 *     begin({ files });                 `+` menu, files dropped on map or table
 *     useBegun((begun) => add(begun));  in the editor, once for each `begin`
 */
export type Begun = { files: File[] } | { text: string };

let waiting: Begun | null = null;
const listeners = new Set<() => void>();
const get = () => waiting;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function begin(begun: Begun): void {
  waiting = begun;
  go(to.fresh({ as: 'files' in begun ? 'file' : 'clipboard' }));
  listeners.forEach((listener) => listener());
}

export function useBegun(take: (begun: Begun) => void): void {
  const latest = useRef(take);
  useEffect(() => {
    latest.current = take;
  });
  const begun = useSyncExternalStore(subscribe, get, get);
  useEffect(() => {
    if (!begun || waiting !== begun) return;
    waiting = null;
    latest.current(begun);
  }, [begun]);
}
