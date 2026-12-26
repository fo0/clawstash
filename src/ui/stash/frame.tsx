import { createContext, useContext } from 'react';
import { Icon } from '../shared/icons';

/** The sheet under the tabs fills the window, or lies in its place. */
interface Frame {
  big: boolean;
  setBig: (big: boolean) => void;
}
export const FrameContext = createContext<Frame>({ big: false, setBig: () => {} });

/** The button in the lower right corner of a tab; it stays there in both states. */
export function Maximize() {
  const { big, setBig } = useContext(FrameContext);
  return (
    <button
      type="button"
      className="t-ib t-end"
      aria-label="Full window"
      aria-pressed={big}
      title={big ? 'Back to normal size (Esc)' : 'Full window'}
      onClick={() => setBig(!big)}
    >
      <Icon name={big ? 'min' : 'max'} />
    </button>
  );
}
