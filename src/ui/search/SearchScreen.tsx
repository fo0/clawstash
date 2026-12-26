import type { SearchRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { OldView } from '../shared/OldView';

export function SearchScreen({ route }: { route: SearchRoute }) {
  return (
    <Screen title="Search">
      <OldView name="Search" route={route} />
    </Screen>
  );
}
