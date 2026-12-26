import { useEffect, useState } from 'react';
import { api, NO_ANSWER } from '../../api';

/** Resolves to whether the server is there: then it has other files than this page asks for. */
const askServer = () =>
  api.adminCheckSession().then(
    () => true,
    () => false,
  );

/**
 * In the place of a part whose code did not come; the rest of the page stays.
 * Unsaved text is no matter of its own: `useUnsaved` keeps it on a reload.
 */
export function NoPart({ again }: { again: () => Promise<unknown> }) {
  /** Undefined until it is known why, so the words do not change under the reader. */
  const [updated, setUpdated] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  useEffect(() => void askServer().then(setUpdated), []);
  const retry = async () => {
    if (busy) return;
    setBusy(true);
    await again().catch(async () => setUpdated(await askServer()));
    setBusy(false);
  };
  if (updated === undefined) return null;
  return (
    <div className="t-none" role="alert">
      <p>{updated ? 'ClawStash was updated' : NO_ANSWER}</p>
      {updated ? (
        <button type="button" className="t-btn" onClick={() => location.reload()}>
          Reload
        </button>
      ) : (
        <button type="button" className="t-btn" onClick={() => void retry()}>
          {busy ? 'Trying…' : 'Try again'}
        </button>
      )}
    </div>
  );
}
