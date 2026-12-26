import type { Activity } from '../../types';
import type { Bar } from '../shared/Bars';
import { day } from '../shared/when';
import { some } from '../shared/count';
import type { Rank } from './Ranks';

/** What the activity answer means, without a browser. */

type Day = Activity['days'][number];
type Client = Activity['clients'][number];

export const VIA: Record<Client['via'], string> = { mcp: 'MCP', api: 'REST', ui: 'Web' };
const LEAST = 7;

/** Without the empty days before the first call, but a week at least. */
export function busyDays(days: readonly Day[]): Day[] {
  const first = days.findIndex(({ reads, writes }) => reads + writes > 0);
  const from = first === -1 ? days.length : first;
  return days.slice(Math.max(0, Math.min(from, days.length - LEAST)));
}

/** The server counts in days of UTC; noon is the same date almost everywhere. */
export const dayName = (it: string) => day(`${it}T12:00`);

export const dayBars = (days: readonly Day[], what: 'reads' | 'writes'): Bar[] =>
  days.map((it) => ({
    key: it.day,
    value: it[what],
    says: `${dayName(it.day)}: ${some(it.reads, 'read')}, ${some(it.writes, 'write')}`,
  }));

/** Who reads most; the server has them by all calls. */
export const readers = (clients: readonly Client[]) =>
  [...clients].sort((a, b) => b.reads - a.reads || b.writes - a.writes);

export const ranksOf = (clients: readonly Client[]): Rank[] =>
  readers(clients).map(({ name, via, reads, writes }) => ({
    key: `${name} ${via}`,
    name,
    more: [name === VIA[via] ? '' : VIA[via], some(writes, 'write')].filter(Boolean).join(', '),
    value: reads,
  }));
