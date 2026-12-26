import type { StartRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { OldView } from '../shared/OldView';

export function MapScreen({ route }: { route: StartRoute }) {
  return (
    <Screen title="Map">
      <OldView name="Map" route={route} />
    </Screen>
  );
}
