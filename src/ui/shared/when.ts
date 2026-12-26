import { useSyncExternalStore } from 'react';

/**
 * Dates in words, everywhere the same, in English and in the time of the reader:
 *
 *     ago(iso)    "now" "12m" "3h" "5d" "6w" "4mo"   beside a name; put `full` in the tooltip
 *     agoText(iso)  "now" "12m ago"          in a sentence
 *     day(iso)    "3 Dec", "3 Dec 2025" in another year
 *     full(iso)   "26 Dec 2026, 09:12"
 *     since(iso)  "since 3 Dec"
 *     daysLeft(iso)  nights until then: 0 on the last day, negative when it is over
 *
 * What cannot be read as a date comes back as it is. A list that stays open
 * calls `useMinute()` once, so its ages keep walking.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

const read = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};
const two = (n: number) => String(n).padStart(2, '0');

export function ago(iso: string, now = Date.now()): string {
  const date = read(iso);
  if (!date) return iso;
  const past = now - date.getTime();
  if (past < MINUTE) return 'now';
  if (past < HOUR) return `${Math.floor(past / MINUTE)}m`;
  if (past < DAY) return `${Math.floor(past / HOUR)}h`;
  if (past < 14 * DAY) return `${Math.floor(past / DAY)}d`;
  if (past < 60 * DAY) return `${Math.floor(past / (7 * DAY))}w`;
  return `${Math.floor(past / (30.4 * DAY))}mo`;
}

export function agoText(iso: string, now = Date.now()): string {
  const age = ago(iso, now);
  return age === 'now' || age === iso ? age : `${age} ago`;
}

export function day(iso: string, now = Date.now()): string {
  const date = read(iso);
  if (!date) return iso;
  const short = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === new Date(now).getFullYear()
    ? short
    : `${short} ${date.getFullYear()}`;
}

export function full(iso: string): string {
  const date = read(iso);
  if (!date) return iso;
  const time = `${two(date.getHours())}:${two(date.getMinutes())}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${time}`;
}

export const since = (iso: string, now?: number): string => `since ${day(iso, now)}`;

export function daysLeft(iso: string, now = Date.now()): number {
  const date = read(iso);
  if (!date) return Infinity;
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  // Rounded: a day with a clock change has 23 or 25 hours.
  const days = Math.round((midnight(date.getTime()) - midnight(now)) / DAY);
  return date.getTime() < now ? Math.min(days, -1) : days;
}

let minute = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();
const get = () => minute;
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => {
    minute = Date.now();
    listeners.forEach((tell) => tell());
  }, MINUTE);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}

/** The time of the last full minute; draws the component again when it moves. */
export const useMinute = (): number => useSyncExternalStore(subscribe, get, get);
