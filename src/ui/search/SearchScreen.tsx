import type { SearchRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { Recent } from './Recent';
import { Results } from './Results';
import { tidy } from '../shared/words';
import './search.css';

/** Everything the field of the top bar finds, shown while one types. */
export function SearchScreen({ route }: { route: SearchRoute }) {
  const asked = tidy(route.q);
  if (asked) return <Results asked={asked} />;
  return (
    <Screen title="Search" className="sr-screen">
      <Recent />
    </Screen>
  );
}
