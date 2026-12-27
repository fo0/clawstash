import { api } from '../../api';
import type { MapLevels, Overview } from '../../knowledge-types';
import { AUTO, MAP_TIMES, type MapTime } from '../../map-days';
import { setting, type Setting } from '../app/setting';

/**
 * The time the map looks at: only what changed within it is shown, or, with `auto`,
 * what changed last and then older ones until the map is well filled. Kept in the
 * browser. The first screen asks with this, so it stays small.
 */

/** Key of the answer over all time; the keys of all others start with it. */
export const OVERVIEW = 'overview';
/** Key of the answer that holds every time. */
export const LEVELS = `${OVERVIEW}/levels`;

/** `all`, then days, from wide to narrow, with `auto` among them. A level is an index in this list. */
export const SPANS: [string, ...string[]] = ['all', ...MAP_TIMES.map(String)];
/** Those with a name people use: in the menu, and one step of a button or key. */
export const NAMED = ['all', '730', AUTO, '90', '30', '7', '1'];

/**
 * The time of the start page; a search has one of its own (`search/address.ts`).
 * Not the older `clawstash_map_days`: that holds `all` for many who never chose it.
 */
export const spanSetting = setting('clawstash_map_span', SPANS, AUTO);

export const levelOf = (span: string) => SPANS.indexOf(span);

export function nameOf(span: string): string {
  if (span === 'all') return 'All';
  if (span === AUTO) return 'Auto';
  const days = Number(span);
  const [count, unit] = days >= 365 ? [days / 365, 'year'] : [days, 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** The time an answer is about. Only `auto` counts the older ones it holds. */
export function spanOf(window: Overview['window']): string {
  if (!window) return 'all';
  return window.older === undefined ? `${window.days}` : AUTO;
}

const timeOf = (span: string): MapTime => (span === AUTO ? AUTO : Number(span));
export const keyOf = (span: string) => (span === 'all' ? OVERVIEW : `${OVERVIEW}/${span}`);
export const askOf = (span: string) => (): Promise<Overview> =>
  span === 'all' ? api.getOverview() : api.getOverview({ days: timeOf(span) });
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
export function zoom(time: Setting<string>, way: Way): void {
  const next = nextOf(time.get(), way);
  if (next) time.set(next);
}
