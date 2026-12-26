import type { Activity } from '../../knowledge-types';
import type { Knowledge } from './index';

/**
 * Reads and writes per day and per caller, from `access_log`.
 *
 * Not built yet: no days, no callers.
 */
export function readActivity(_knowledge: Knowledge, days: number): Activity {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  return { since, days: [], clients: [], top: [] };
}
