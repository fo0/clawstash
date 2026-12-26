import { useState } from 'react';
import { NO_ANSWER } from '../../api';

/** The server did not answer the very first question. The window's focus asks again too. */
export function Lost({ onAgain }: { onAgain: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const again = async () => {
    if (busy) return;
    setBusy(true);
    await onAgain();
    setBusy(false);
  };
  return (
    <main className="t-none" aria-busy={busy}>
      <h1 className="t-h3">{NO_ANSWER}</h1>
      <button type="button" className="t-btn main" onClick={() => void again()}>
        {busy ? 'Trying…' : 'Try again'}
      </button>
    </main>
  );
}
