import { api } from '../../api';
import type { MapLevels, Overview } from '../../knowledge-types';
import { MAP_DAYS } from '../../map-days';
import { setting } from '../app/setting';

/**
 * The time the map looks at: only what changed within it is shown. Kept in the
 * browser. The first screen asks with this, so it stays small.
 */

/** Key of the answer over all time; the keys of all others start with it. */
export const OVERVIEW = 'overview';
/** Key of the answer that holds every time. */
export const LEVELS = `${OVERVIEW}/levels`;

/** `all`, then days, from wide to narrow. A level is an index in this list. */
export const SPANS: [string, ...string[]] = ['all', ...MAP_DAYS.map(String)];
/** Those with a name people use: in the menu, and one step of a button or key. */
export const NAMED = ['all', '365', '90', '30', '7', '1'];

export const spanSetting = setting('clawstash_map_days', SPANS);

export const levelOf = (span: string) => SPANS.indexOf(span);

export function nameOf(span: string): string {
  if (span === 'all') return 'All';
  const days = Number(span);
  const [count, unit] = days >= 365 ? [days / 365, 'year'] : [days, 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

export const keyOf = (span: string) => (span === 'all' ? OVERVIEW : `${OVERVIEW}/${span}`);
export const askOf = (span: string) => (): Promise<Overview> =>
  span === 'all' ? api.getOverview() : api.getOverview({ days: Number(span) });
export const askLevels = (): Promise<MapLevels> => api.getMapLevels();

/** 1 zooms in to a shorter time, -1 out to a longer one. */
export type Way = 1 | -1;

/** The next time with a name; from one between two of them the nearer end that way. */
export function nextOf(span: string, way: Way): string | undefined {
  const level = levelOf(span);
  return way > 0
    ? NAMED.find((it) => levelOf(it) > level)
    : NAMED.filter((it) => levelOf(it) < level).at(-1);
}

/** One step; nothing at the ends. */
export function zoom(way: Way): void {
  const next = nextOf(spanSetting.get(), way);
  if (next) spanSetting.set(next);
}
