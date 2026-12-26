import { useApp } from '../app/store';
import { backupRun } from './useBackup';

/** Starts a run; all of them show the one that is on its way. */
export function RunButton({ main }: { main?: boolean }) {
  const { admin } = useApp();
  const busy = backupRun.useBusy();
  if (!admin) return null;
  return (
    <button
      type="button"
      className={main ? 't-btn main' : 't-btn'}
      // Not `disabled`: the focus would fall out of the page while it runs.
      aria-disabled={busy}
      onClick={() => void backupRun.start()}
    >
      {busy ? 'Backing up' : 'Back up now'}
    </button>
  );
}
