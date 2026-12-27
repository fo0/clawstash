import { to } from '../app/route';
import { full } from '../shared/when';
import type { ChangedValue } from '../../knowledge-types';
import type { Small } from './model';
import type { MapView } from './view';

/** Where the names on the map lead, and what their tooltips say. */

/** A changed stash opens where it changed. */
export const placeOf = ({ id, change }: Small) =>
  to.stash(id, change?.file ? { file: change.file, line: change.line ?? 0 } : {});

/** The way to what the map of the store only counts. */
export const REST: MapView['rest'] = {
  more: { route: to.start({ view: 'table' }), title: 'All stashes in the table' },
  ended: { route: to.start({ view: 'table', only: 'ended' }), title: 'Ended stashes in the table' },
  changed: { route: to.start({ view: 'table', only: 'changed' }) },
};

const valueText = ({ label, old, now }: ChangedValue): string =>
  [label, old && `${old} →`, now].filter(Boolean).join(' ');

/** The whole name, and what the sign had no room for. */
export function tipOf({ name, change }: Small, state = '', cut = false): string {
  const more = change?.more ? `+${change.more}` : '';
  return [
    name,
    cut && state,
    ...(cut ? (change?.values ?? []).map(valueText) : []),
    cut && more,
    change && `${change.kind === 'new' ? 'New' : 'Changed'} ${full(change.at)}`,
  ]
    .filter(Boolean)
    .join('\n');
}
