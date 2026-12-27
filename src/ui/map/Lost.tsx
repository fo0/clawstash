import { useRef } from 'react';
import { useSteps } from './useWheel';

/** The time that is asked for did not come. Another one may be there: the wheel leads on. */
export function Lost({ error, onAgain }: { error: Error; onAgain: () => void }) {
  const element = useRef<HTMLDivElement>(null);
  useSteps(element);
  return (
    <div ref={element} className="t-none">
      <p>{error.message}</p>
      <button type="button" className="t-btn" onClick={onAgain}>
        Try again
      </button>
    </div>
  );
}
