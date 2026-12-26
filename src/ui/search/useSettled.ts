import { useEffect, useState } from 'react';

/** The value once it has stood still for `ms`. The first one counts at once. */
export function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  // From nothing to something there is nothing to wait for.
  if (!settled && value) setSettled(value);
  useEffect(() => {
    if (settled === value) return;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [settled, value, ms]);
  return settled || value;
}
