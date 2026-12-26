import { useState } from 'react';
import { api } from '../../api';
import type { Stash } from '../../types';
import { fail, over, say } from '../app/toast';
import { useLoad } from '../app/useLoad';
import { wordOf } from '../settings/backupWords';
import { MenuItem, MenuLine } from '../shared/Menu';
import { SureItem } from '../shared/Sure';
import { agoText } from '../shared/when';
import { showStash } from './useStash';

/** GitHub backup of one stash, in "…". Nothing at all while no backup is set up. */
export function BackupItems({ stash }: { stash: Stash }) {
  const { id, backup_enabled: on } = stash;
  // Names the answer, and what failed.
  const name = `backup/${id}`;
  const { data, reload } = useLoad(name, () => api.getBackupStatus(id));
  const [busy, setBusy] = useState(false);
  if (!data?.configured) return null;
  const state = data.states.find((it) => it.stash_id === id);
  const done = agoText(state?.last_synced_at ?? '');

  /** `of`: the name of what fails, where that is not one request. */
  const run = async (action: () => Promise<void>, of?: string) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      fail(error, of);
    }
    setBusy(false);
    reload();
  };
  const backUp = () =>
    run(async () => {
      const { status, message } = await api.triggerBackupSync({ stashId: id });
      if (status === 'error') return fail(message, name);
      over(name);
      say(status === 'skipped' ? 'The backup is up to date' : message);
    }, name);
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
        <small>{!on ? 'excluded' : state ? wordOf(state) || done : 'not backed up yet'}</small>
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
