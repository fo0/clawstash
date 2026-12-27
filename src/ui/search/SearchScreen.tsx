import type { SearchRoute } from '../app/route';
import { HitMap } from '../app/parts';
import { Screen } from '../app/Screen';
import { useShown } from '../app/shown';
import { NoPart } from '../shared/NoPart';
import { tidy } from '../shared/words';
import { Recent } from './Recent';
import { Results } from './Results';
import { ViewSwitch } from './ViewSwitch';
import './search.css';

/** Everything the field of the top bar finds, shown while one types: as a list or on the map. */
export function SearchScreen({ route }: { route: SearchRoute }) {
  const asked = tidy(route.q);
  const isMap = !!asked && route.view === 'map';
  // Behind the list too, so that the switch answers at once.
  const isShown = useShown();
  const { it, again } = HitMap.useLoaded(isMap || isShown);
  if (isMap && it) return <it.HitMap asked={asked} tag={route.tag} />;
  if (isMap) {
    return (
      <Screen title="Search" ready={!!again} className="sr-screen">
        <div className="sr-side">
          <div className="sr-bar">
            <ViewSwitch view="map" />
          </div>
          {again && <NoPart again={again} />}
        </div>
      </Screen>
    );
  }
  if (asked) return <Results asked={asked} tag={route.tag} />;
  return (
    <Screen title="Search" className="sr-screen">
      <Recent />
    </Screen>
  );
}
