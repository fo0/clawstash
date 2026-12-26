import { useState } from 'react';
import { api } from '../../api';
import type { BackupSyncState, Stash } from '../../types';
import { fail, say } from '../app/toast';
import { useLoad } from '../app/useLoad';
import { MenuItem, MenuLine } from '../shared/Menu';
import { SureItem } from '../shared/Sure';
import { ago } from '../shared/when';
import { showStash } from './useStash';

const WORDS: Record<BackupSyncState, string> = {
  idle: 'Backed up',
  pending: 'Backup pending',
  syncing: 'Backing up…',
  error: 'Backup failed',
};

/** GitHub backup of one stash, in "…". Nothing at all while no backup is set up. */
export function BackupItems({ stash }: { stash: Stash }) {
  const { id, backup_enabled: on } = stash;
  const { data, reload } = useLoad(`backup/${id}`, () => api.getBackupStatus(id));
  const [busy, setBusy] = useState(false);
  if (!data?.configured) return null;
  const state = data.states.find((it) => it.stash_id === id);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      fail(error);
    }
    setBusy(false);
    reload();
  };
  const backUp = () =>
    run(async () => {
      const { status, message } = await api.triggerBackupSync({ stashId: id });
      if (status === 'error') fail(message);
      else say(status === 'skipped' ? 'The backup is up to date' : message);
    });
  const include = (next: boolean) =>
    run(async () => {
      showStash(await api.setStashBackupEnabled(id, next));
      say(next ? 'In the GitHub backup' : 'Out of the GitHub backup');
    });

  return (
    <>
      <MenuLine />
      <p className="sp-menu-note" title={state?.error || undefined}>
        GitHub backup
        <small>
          {!on ? 'Excluded' : state ? WORDS[state.state] : 'Not backed up yet'}
          {on &&
            state?.state === 'idle' &&
            state.last_synced_at &&
            ` ${ago(state.last_synced_at)} ago`}
        </small>
      </p>
      {on ? (
        <>
          <MenuItem disabled={busy} onSelect={() => void backUp()}>
            Back up now
          </MenuItem>
          <SureItem
            disabled={busy}
            title="Removes the copy of this stash from the backup"
            asking="Click again to exclude"
            onSure={() => void include(false)}
          >
            Exclude from backup
          </SureItem>
        </>
      ) : (
        <MenuItem disabled={busy} onSelect={() => void include(true)}>
          Include in backup
        </MenuItem>
      )}
    </>
  );
}
