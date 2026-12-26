import type { Overview } from '../../knowledge-types';
import type { Knowledge } from './index';

/**
 * The answer behind the map and `get_overview`.
 *
 * Not built yet: never ready.
 */
export function buildOverview(_knowledge: Knowledge, since: string): Overview {
  return {
    ready: false,
    as_of: new Date().toISOString(),
    since,
    total: 0,
    ended: 0,
    changed: [],
    changed_total: 0,
    mains: [],
    lines: [],
    loose: { items: [], more: 0 },
    tags: [],
  };
}
