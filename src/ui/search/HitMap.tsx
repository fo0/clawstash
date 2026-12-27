import { useMemo } from 'react';
import { recordRecentSearch } from '../../utils/recent-searches';
import { useFieldKeys } from '../app/fieldKeys';
import { to } from '../app/route';
import { useHere } from '../app/useRoute';
import { Inside } from '../map/Inside';
import { MapBody } from '../map/MapBody';
import { MapViewContext, type BarProps, type MapView } from '../map/view';
import { Zoom } from '../map/Zoom';
import { change, searchTime } from './address';
import { NotAll } from './Bar';
import { Nothing } from './Nothing';
import { TagFilter } from './TagFilter';
import { useHits } from './useHits';
import { ViewSwitch } from './ViewSwitch';

/** The switch where the list has it, the time, and how many hits are in it. */
function Bar({ overview, zooms = true, children }: BarProps) {
  const { route } = useHere();
  const tag = route.screen === 'search' && route.tag;
  const isAny = !!overview?.total && overview.match === 'any';
  return (
    <div className="mp-bar">
      <ViewSwitch view="map" />
      {zooms && <Zoom />}
      <Inside {...{ overview, zooms }} />
      {(isAny || tag) && (
        <div className="mp-news">
          {isAny && (
            <p className="mp-count">
              <NotAll />
            </p>
          )}
          {tag && <TagFilter tag={tag} />}
        </div>
      )}
      {children}
    </div>
  );
}

/** The one stop for Tab on the plane, or the first row. */
const FIRST = '.mp-plane a[tabindex="0"], .mp-list a';

/**
 * The hits of a search on the map, and nothing else on it. What a hit is tied to, asked
 * for as one points at it or opens its row, may lie outside the search.
 */
export function HitMap({ asked, tag }: { asked: string; tag: string }) {
  const { hits, shown } = useHits(asked, tag);
  const words = hits?.query ?? asked;
  const view = useMemo((): MapView => {
    const list = to.search(words, { tag });
    return {
      ...{ time: searchTime, Bar, thing: 'hit' },
      rest: {
        more: { route: list, title: 'All hits in the list' },
        ended: { route: list, title: 'Ended hits in the list' },
        changed: { route: list, title: 'All hits in the list' },
      },
      onOpen: () => recordRecentSearch(words),
    };
  }, [words, tag]);

  useFieldKeys((event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
    event.preventDefault();
    document.querySelector<HTMLElement>(FIRST)?.focus();
  });

  const { total, ended, ready } = hits?.all ?? { total: 0, ended: 0, ready: false };
  const none = !hits ? null : total === 0 ? (
    <Nothing hits={{ query: hits.query, tag: hits.tag, match: hits.all.match }} />
  ) : (
    <div className="t-none">
      <p>All hits are ended</p>
      <button type="button" className="t-btn" onClick={() => change({ view: '' })}>
        Show the list
      </button>
    </div>
  );
  return (
    <MapViewContext value={view}>
      <MapBody
        {...{ title: 'Search', className: 'mp-hits', ...shown, none }}
        isNone={ready && ended === total}
        waiting={<Bar />}
      />
    </MapViewContext>
  );
}
