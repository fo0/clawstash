import { api } from '../../api';
import { getHere } from '../app/nav';
import { useApp } from '../app/store';
import { fail, over, say } from '../app/toast';
import { refresh, useLoad } from '../app/useLoad';
import { runsOf, standing } from './backupWords';
import { job, reason } from './cell';

/** Mirror of the ceiling of the route; one run can take many entries. */
const LOG_LIMIT = 200;

/**
 * All keys start with `backup`, so `refresh('backup')` after a write or a run
 * brings the tile, the strip and the mark in the top bar up to date. `backup`
 * itself is the one the top bar uses.
 */
export const useStatus = () => useLoad('backup/status', () => api.getBackupStatus());
export function useStanding() {
  const { data: status } = useStatus();
  const { data: stats } = useLoad('stats', () => api.getStats());
  return status && stats ? standing(status, stats.totalStashes) : undefined;
}
export function useRuns() {
  const loaded = useLoad('backup/log', () => api.getBackupLog({ limit: LOG_LIMIT }));
  return { loaded, runs: loaded.data && runsOf(loaded.data.entries) };
}
export function useSettings() {
  const { admin } = useApp();
  return useLoad(admin ? 'backup' : null, () => api.getBackupSettings());
}

/** What happened is seen in the settings; a reader elsewhere is told. */
export const elsewhere = () => getHere().route.screen !== 'settings';

/** Tile, page and alert start the same run. */
export const backupRun = job(async () => {
  try {
    const { status, message } = await api.triggerBackupSync();
    if (status === 'error') {
      if (elsewhere()) fail(`Backup failed. ${message}`, 'backup');
    } else {
      over('backup');
      if (status !== 'success') say(message);
      else if (elsewhere()) say('Backup done');
    }
  } catch (error) {
    fail(`Backup not started. ${reason(error)}`, 'backup');
  } finally {
    refresh('backup');
  }
});
