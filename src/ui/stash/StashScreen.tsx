import type { StashRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { OldView } from '../shared/OldView';

export function StashScreen({ route }: { route: StashRoute }) {
  return (
    <Screen title="Stash">
      <OldView name="Stash" route={route} />
    </Screen>
  );
}
