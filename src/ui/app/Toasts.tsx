import { useEffect, useState, useSyncExternalStore } from 'react';
import { Icon } from '../shared/icons';
import { dismiss, getNotices, subscribeNotices, type Notice } from './toast';

const NOTICE_MS = 3000;
const UNDO_MS = 8000;

function Toast({ notice, stays = false }: { notice: Notice; stays?: boolean }) {
  const { id, text, undo } = notice;
  // The clock stops while the pointer or the focus is on it.
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (stays || held) return;
    const timer = setTimeout(() => dismiss(id), undo ? UNDO_MS : NOTICE_MS);
    return () => clearTimeout(timer);
  }, [id, undo, stays, held]);
  return (
    <div
      className={stays ? 't-toast t-toast-error' : 't-toast'}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span title={text} dir="auto">
        {text}
      </span>
      {undo && (
        <button
          type="button"
          className="t-undo"
          onClick={() => {
            dismiss(id);
            undo();
          }}
        >
          Undo
        </button>
      )}
      <button type="button" aria-label="Close" title="Close" onClick={() => dismiss(id)}>
        <Icon name="x" size={15} />
      </button>
    </div>
  );
}

/**
 * Both regions stand from the start: a region that appears with its text is not
 * read out. `locked`: over the login nothing can be taken back, it is only said.
 */
export function Toasts({ locked }: { locked?: boolean }) {
  const { notice, error } = useSyncExternalStore(subscribeNotices, getNotices, getNotices);
  return (
    <div className="t-toasts">
      <div role="alert">{error && <Toast key={error.id} notice={error} stays />}</div>
      <div role="status">
        {notice && (
          <Toast key={notice.id} notice={locked ? { ...notice, undo: undefined } : notice} />
        )}
      </div>
    </div>
  );
}
