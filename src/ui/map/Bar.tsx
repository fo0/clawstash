import type { MouseEvent, ReactNode } from 'react';
import { api } from '../../api';
import type { Overview } from '../../knowledge-types';
import { Link } from '../app/Link';
import { getHere, replace } from '../app/nav';
import { to } from '../app/route';
import { fail, say } from '../app/toast';
import { peek, put, refresh } from '../app/useLoad';
import { count, some } from '../shared/count';
import { Seg } from '../shared/Seg';
import { day, full, since } from '../shared/when';
import { keyOf, LEVELS, nameOf, OVERVIEW, SPANS } from './span';
import { Zoom } from './Zoom';

/** The day alone says nothing on the day itself. */
const from = (iso: string) =>
  day(iso) === day(new Date().toISOString()) ? `since ${full(iso).split(', ')[1]}` : since(iso);

/** Says in every answer that is there, for whatever time, what changed since when. */
function putChanges(news: Pick<Overview, 'since' | 'changed' | 'changed_total'>): void {
  for (const key of [LEVELS, ...SPANS.map(keyOf)]) {
    const answer = peek<object>(key);
    if (answer) put(key, { ...answer, ...news });
  }
}

/** Shown at once; what changed after this answer came stays marked. */
async function markSeen(shown: Overview): Promise<void> {
  const { since, changed, changed_total } = shown;
  putChanges({ since: shown.as_of, changed: [], changed_total: 0 });
  try {
    const { previous } = await api.setSeen(shown.as_of);
    say(`Marked ${count(shown.changed_total)} as seen`, {
      undo: () => {
        // The other times may have come since, with nothing changed in them.
        putChanges({ since, changed, changed_total });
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

interface Props {
  overview?: Overview;
  /** The time can be changed. */
  zooms?: boolean;
  children?: ReactNode;
}

/**
 * How much changed since when, as soon as that is known, the time the map looks
 * at with how many stashes are in it, and the switch to the table.
 */
export function Bar({ overview, zooms = true, children }: Props) {
  const { changed_total: changed = 0, total = 0, ended = 0, ready, window: time } = overview ?? {};
  const inside = time ? time.inside : total - ended;
  const seen = (shown: Overview) => (event: MouseEvent) => {
    // The button goes; the keyboard stays in this row.
    event.currentTarget
      .closest('.mp-bar')
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
    void markSeen(shown);
  };
  return (
    <div className="mp-bar">
      {overview && changed > 0 && (
        <div className="mp-news">
          <Link
            to={to.start({ view: 'table', only: 'changed' })}
            className="mp-count"
            title={`Changed ${from(overview.since)}, in the table`}
          >
            <b>{count(changed)}</b> changed {from(overview.since)}
          </Link>
          <button
            type="button"
            className="t-btn ghost"
            title="Mark all as seen"
            onClick={seen(overview)}
          >
            Seen
          </button>
        </div>
      )}
      {zooms && <Zoom />}
      {ready && zooms ? (
        <div className="mp-count mp-inside">
          {/* Runs while the map zooms (`zoom/engine.ts`); said once it is there. */}
          <span aria-hidden="true">
            <b data-t="inside" style={{ minWidth: `${count(total).length}ch` }}>
              {count(inside)}
            </b>{' '}
            of {count(total)} <span>{total === 1 ? 'stash' : 'stashes'}</span>
          </span>
          <p className="t-hide" aria-live="polite">
            {time ? nameOf(`${time.days}`) : 'All'}: {count(inside)} of{' '}
            {some(total, 'stash', 'stashes')}
          </p>
        </div>
      ) : (
        total > 0 && (
          <p className="mp-count mp-inside">
            <b>{count(total)}</b> <span>{total === 1 ? 'stash' : 'stashes'}</span>
          </p>
        )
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
