import type { AccessLogEntry } from '../../types';
import { ACCESS_LOG_CSV_COLUMNS, csvCell } from '../../utils/access-log-csv';
import { userAgentLabel } from '../../utils/user-agent';
import { some } from '../settings/names';
import { day } from '../shared/when';

/** Who read and wrote a stash, without a browser. */

/** The server gives no more than this. */
export const LOG_MAX = 1000;
const DAYS = 30;

/** The token that called, else its program, else the address. */
export const callerOf = ({ client, user_agent, ip }: AccessLogEntry): string =>
  client || userAgentLabel(user_agent) || ip || '';

export const isRead = ({ action }: Pick<AccessLogEntry, 'action'>): boolean =>
  action.startsWith('read');

/** `read_file:notes.md` as "read notes.md", `backup_enable` as "backup enable". */
export function doingOf({ action }: Pick<AccessLogEntry, 'action'>): { does: string; on: string } {
  const [verb = '', ...rest] = action.split(':');
  return { does: (verb === 'read_file' ? 'read' : verb).replace(/_/g, ' '), on: rest.join(':') };
}

export interface DayBar {
  key: string;
  /** "4 Dec" */
  day: string;
  value: number;
  /** "4 Dec: 26 reads, 2 writes" */
  says: string;
}

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

/**
 * One bar for each of the last 30 days, in the days of the reader. When the
 * answer was cut, the days before its oldest call are left out: nobody knows
 * how many there were. The newest entry comes first.
 */
export function barsOf(
  entries: readonly AccessLogEntry[],
  { now, from }: { now: number; from?: string },
): DayBar[] {
  const counts = new Map<string, { reads: number; writes: number }>();
  for (const entry of entries) {
    const key = dayKey(new Date(entry.timestamp));
    const its = counts.get(key) ?? { reads: 0, writes: 0 };
    its[isRead(entry) ? 'reads' : 'writes']++;
    counts.set(key, its);
  }
  const start = from ? new Date(from).setHours(0, 0, 0, 0) : 0;
  const bars: DayBar[] = [];
  for (let back = DAYS - 1; back >= 0; back--) {
    // Counted in dates, not in hours: a day with a clock change has 23 or 25.
    const date = new Date(now);
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - back);
    if (date.getTime() < start) continue;
    const key = dayKey(date);
    const { reads, writes } = counts.get(key) ?? { reads: 0, writes: 0 };
    const name = day(date.toISOString(), now);
    const says = `${name}: ${some(reads, 'read')}, ${some(writes, 'write')}`;
    bars.push({ key, day: name, value: reads + writes, says });
  }
  return bars;
}

/** The columns the export always had, and the caller behind them. */
const COLUMNS = [...ACCESS_LOG_CSV_COLUMNS, 'client'] as const;

export const csvOf = (entries: readonly AccessLogEntry[]): string =>
  [
    COLUMNS.join(','),
    ...entries.map((entry) => COLUMNS.map((column) => csvCell(entry[column])).join(',')),
    '',
  ].join('\r\n');

/** Within a few seconds the call is the one that wrote what the stash is now. */
const SAME_MS = 5000;
const WRITES = /^(?:create|update|restore_version)/;

/** Who made the version of this date, as far as the log knows: "atlas, MCP". */
export function writerOf(
  entries: readonly AccessLogEntry[],
  updated: string,
): AccessLogEntry | undefined {
  const at = Date.parse(updated);
  return entries.find(
    (it) => WRITES.test(it.action) && Math.abs(Date.parse(it.timestamp) - at) < SAME_MS,
  );
}

/**
 * Who set the state of a stash. A write of the content may have carried it, so
 * every write since the last one of the state alone counts. '' when the log is
 * younger than all of them.
 */
export function stateSource(entries: readonly AccessLogEntry[]): string {
  const alone = entries.findIndex(({ action }) => action === 'state');
  const since = alone < 0 ? entries : entries.slice(0, alone + 1);
  const writes = since.filter(({ action }) => action === 'state' || WRITES.test(action));
  if (writes.length === 0) return '';
  const hands = writes.filter(({ source }) => source === 'ui').length;
  if (hands === 0) return 'Set by an agent';
  return hands === writes.length ? 'Set by hand' : 'Set by hand or an agent';
}
