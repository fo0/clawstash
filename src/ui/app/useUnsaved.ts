import { useCallback, useEffect, useRef } from 'react';
import { getHere, go } from './nav';
import { say } from './toast';

/**
 * Unsaved text never blocks the way out: the draft is kept and a notice offers
 * the way back. Only closing or reloading the tab asks, that is the browser's.
 *
 *     const saved = useUnsaved(dirty, () => saveDraft(id, form));
 *     …after saving, before `go`:  saved();
 */
export function useUnsaved(dirty: boolean, keep: () => void): () => void {
  const latest = useRef({ dirty, keep });
  useEffect(() => {
    latest.current = { dirty, keep };
  });
  useEffect(() => {
    if (!dirty) return;
    const ask = (event: BeforeUnloadEvent) => {
      latest.current.keep();
      event.preventDefault();
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [dirty]);
  useEffect(() => {
    const { route } = getHere();
    return () => {
      if (!latest.current.dirty) return;
      latest.current.keep();
      say('Draft kept', { undo: () => go(route) });
    };
  }, []);
  return useCallback(() => {
    latest.current = { ...latest.current, dirty: false };
  }, []);
}
