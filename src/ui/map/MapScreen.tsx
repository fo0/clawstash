import type { StartRoute } from '../app/route';
import { NoPart } from '../shared/NoPart';
import { part } from '../shared/part';
import { Bar } from './Bar';
import { MapBody } from './MapBody';
import { spanSetting } from './span';
import { useOverview } from './useOverview';
import { MapViewContext, type MapView } from './view';
import { REST } from './ways';

const empty = part(() => import('./Empty'));

/** The map of the store. */
const STORE: MapView = { time: spanSetting, Bar, thing: 'stash', rest: REST };

/** The start screen: the main stashes and how they stand, what changed, what belongs together. */
export function MapScreen(_: { route: StartRoute }) {
  const shown = useOverview();
  const overview = shown.here?.overview;
  const { total = 0, ended = 0, ready, mains = [], window: time } = overview ?? {};
  // All of it and `auto` hold every store that has a running stash.
  const isWhole = !time || time.older !== undefined;
  const isNone =
    !!overview && (total === 0 || (!!ready && isWhole && !mains.length && ended === total));
  const { it, again } = empty.useLoaded(isNone);
  const none = it ? <it.Empty overview={overview!} /> : again && <NoPart again={again} />;
  return (
    <MapViewContext value={STORE}>
      <MapBody title="Map" {...shown} {...{ isNone, none }} />
    </MapViewContext>
  );
}
