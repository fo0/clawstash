import type { SettingsRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { OldView } from '../shared/OldView';

export function SettingsScreen({ route }: { route: SettingsRoute }) {
  return (
    <Screen title="Settings">
      <OldView name="Settings" route={route} />
    </Screen>
  );
}
