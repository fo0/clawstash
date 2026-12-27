import { AUTO, AUTO_DAYS } from '../../../map-days';
import { nameOf, SPANS } from '../span';

/** Time by level, where a level may lie between two of `SPANS`. Pure. */

export const LAST = SPANS.length - 1;

/** All time has no length; what the control counts down from on the way to two years. */
const LONGEST = 4 * 365;
const LENGTHS: Record<string, number> = { all: LONGEST, [AUTO]: AUTO_DAYS };
const days = SPANS.map((span) => LENGTHS[span] ?? Number(span));

/** In days; even steps between two levels are even parts of the time, not even days. */
export function daysAt(level: number): number {
  const from = Math.min(LAST - 1, Math.max(0, Math.floor(level)));
  const part = level - from;
  return days[from] * (days[from + 1] / days[from]) ** part;
}

/** What the control says while the time runs: "43 days". On a level the name of it. */
export function timeAt(level: number): string {
  const near = Math.round(level);
  if (Math.abs(level - near) < 0.02 || level < 0.15) return nameOf(SPANS[near]);
  const count = daysAt(level);
  if (count < 365) return nameOf(String(Math.max(1, Math.round(count))));
  const years = (count / 365).toFixed(1);
  return years === '1.0' ? '1 year' : `${years} years`;
}

/**
 * Where in the time between two levels a date lies, 0 at the longer end. Around
 * `auto` things also go by rule, whatever their date: then it is one of the ends.
 */
export function partOf(level: number, date: string, now: number): number {
  const age = Math.max(0.01, (now - Date.parse(date)) / 86_400_000);
  const part = Math.log(days[level] / age) / Math.log(days[level] / days[level + 1]);
  return Math.min(1, Math.max(0, part));
}
