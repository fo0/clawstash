import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../shared/icons';

/** What the tabs share with the row above them. */
interface Frame {
  /** The stash fills the window: only that row and the text are left. */
  big: boolean;
  setBig: (big: boolean) => void;
  /** The place in the row for what a tab brings along; null on the phone. */
  slot: HTMLElement | null;
  setSlot: (slot: HTMLElement | null) => void;
}
export const FrameContext = createContext<Frame>({
  big: false,
  setBig: () => {},
  slot: null,
  setSlot: () => {},
});

/** Where `InRow` puts things. */
export function RowSlot() {
  const { setSlot } = useContext(FrameContext);
  return <div className="sp-tools" ref={setSlot} />;
}

/** Controls of a tab that stand in the row of the tabs, so the text has the whole height. */
export function InRow({ children }: { children: ReactNode }) {
  const { slot } = useContext(FrameContext);
  return slot && createPortal(children, slot);
}

/** The last one in the row of the tabs; it stays there in both states. */
export function Maximize() {
  const { big, setBig } = useContext(FrameContext);
  return (
    <button
      type="button"
      className="t-ib"
      aria-label="Full window"
      aria-pressed={big}
      title={big ? 'Back to normal size (Esc)' : 'Full window'}
      onClick={() => setBig(!big)}
    >
      <Icon name={big ? 'min' : 'max'} />
    </button>
  );
}
