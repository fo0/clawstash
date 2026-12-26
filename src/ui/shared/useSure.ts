import { useCallback, useEffect, useRef, useState } from 'react';

const SURE_MS = 5000;

/**
 * The second click confirms: for the few things without a way back. Several
 * buttons of one list share one hook, so only one is armed at a time.
 *
 *     const { armed, press } = useSure();
 *     <button className={armed === id ? 't-ib sure' : 't-ib'} onClick={() => press(id, remove)}>
 *
 * For a single button take `Sure` or, in a menu, `SureItem` (`Sure.tsx`).
 */
export function useSure() {
  const [armed, setArmed] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const press = useCallback(
    (key: string, run: () => void) => {
      clearTimeout(timer.current);
      if (armed === key) {
        setArmed('');
        run();
        return;
      }
      setArmed(key);
      timer.current = setTimeout(() => setArmed(''), SURE_MS);
    },
    [armed],
  );
  return { armed, press };
}
