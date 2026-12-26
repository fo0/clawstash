import type { MouseEvent, ReactNode } from 'react';
import { api } from '../../api';
import type { Overview } from '../../knowledge-types';
import { Link } from '../app/Link';
import { getHere, replace } from '../app/nav';
import { to } from '../app/route';
import { fail, say } from '../app/toast';
import { put, refresh } from '../app/useLoad';
import { Seg } from '../shared/Seg';
import { day, full, since } from '../shared/when';
import { OVERVIEW } from './model';

/** The day alone says nothing on the day itself. */
const from = (iso: string) =>
  day(iso) === day(new Date().toISOString()) ? `since ${full(iso).split(', ')[1]}` : since(iso);

const names = (count: number) => (count === 1 ? 'stash' : 'stashes');

/** Shown at once; what changed after this answer came stays marked. */
async function markSeen(shown: Overview): Promise<void> {
  put(OVERVIEW, { ...shown, since: shown.as_of, changed: [], changed_total: 0 });
  try {
    const { previous } = await api.setSeen(shown.as_of);
    say(`Marked ${shown.changed_total} as seen`, {
      undo: () => {
        put(OVERVIEW, shown);
        api
          .setSeen(previous)
          .catch(fail)
          .finally(() => refresh(OVERVIEW));
      },
    });
  } catch (error) {
    fail(error);
  }
  refresh(OVERVIEW);
}

/** How much changed since when, and the switch to the table. */
export function Bar({ overview, children }: { overview: Overview; children?: ReactNode }) {
  const { changed_total: changed, total } = overview;
  const seen = (event: MouseEvent) => {
    // The button goes; the keyboard stays in this row.
    event.currentTarget.parentElement
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
    void markSeen(overview);
  };
  return (
    <div className="mp-bar">
      {changed > 0 ? (
        <>
          <Link
            to={to.start({ view: 'table', only: 'changed' })}
            className="mp-count"
            title={`Changed ${from(overview.since)}, in the table`}
          >
            <b>{changed}</b> changed {from(overview.since)}
          </Link>
          <button type="button" className="t-btn ghost" title="Mark all as seen" onClick={seen}>
            Seen
          </button>
        </>
      ) : (
        <p className="mp-count">
          <b>{total}</b> {names(total)}
        </p>
      )}
      {children}
      <Seg
        small
        className="t-end"
        label="View"
        value="map"
        options={[
          { value: 'map', label: 'Map' },
          { value: 'table', label: 'Table' },
        ]}
        onChange={(view) => {
          // The filter of the table waits in the address while the map is shown.
          const { route } = getHere();
          if (view !== 'map' && route.screen === 'start') replace({ ...route, view });
        }}
      />
    </div>
  );
}
