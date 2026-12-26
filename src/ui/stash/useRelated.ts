import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { useLoad } from '../app/useLoad';

/** While the server still builds what belongs together: 2, 4, then every 8 seconds. */
const FIRST_WAIT_MS = 2000;
const LAST_WAIT_MS = 8000;
/** Then it is left alone: a stash whose index cannot be built never gets ready. */
const MOST_TRIES = 10;

/** What belongs to a stash. `id` is missing until it is known in full. */
export function useRelated(id: string | undefined) {
  // The same key as the list beside the map.
  const answer = useLoad(id ? `stash/${id}/related` : null, () => api.getRelated(id!));
  const { data, busy, reload } = answer;
  const building = data?.ready === false;

  const tries = useRef(0);
  useEffect(() => {
    tries.current = 0;
  }, [id]);
  useEffect(() => {
    if (!building) {
      tries.current = 0;
      return;
    }
    if (busy) return;
    let timer = 0;
    // Nobody waits for it in a tab that is not looked at.
    const wait = () => {
      window.clearTimeout(timer);
      if (document.hidden || tries.current >= MOST_TRIES) return;
      const ms = Math.min(LAST_WAIT_MS, FIRST_WAIT_MS * 2 ** tries.current);
      timer = window.setTimeout(() => {
        tries.current++;
        reload();
      }, ms);
    };
    wait();
    document.addEventListener('visibilitychange', wait);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', wait);
    };
  }, [building, busy, reload]);

  const [waited, setWaited] = useState('');
  if (building && id && waited !== id) setWaited(id);
  return {
    ...answer,
    /** It was still being built when it was first shown: its place stays, whatever comes. */
    waited: !!id && waited === id,
  };
}
