import { useLayoutEffect, useRef } from 'react';

/**
 * The search field stands in the top bar, its hits in the search screen. Arrows,
 * Page keys and Enter that are typed in the field go to the screen:
 *
 *     useFieldKeys((event) => { if (event.key === 'ArrowDown') { …; event.preventDefault(); } });
 *
 * Move a marked hit and leave the focus in the field, so typing can go on.
 */
type Handler = (event: KeyboardEvent) => void;
let handler: Handler | null = null;

export function useFieldKeys(handle: Handler): void {
  const latest = useRef(handle);
  useLayoutEffect(() => {
    latest.current = handle;
  });
  useLayoutEffect(() => {
    const mine: Handler = (event) => latest.current(event);
    handler = mine;
    return () => {
      if (handler === mine) handler = null;
    };
  }, []);
}

const KEYS = ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Enter'];
/** True when a screen took it. */
export function sendFieldKey(event: KeyboardEvent): boolean {
  if (!handler || !KEYS.includes(event.key)) return false;
  handler(event);
  return true;
}
