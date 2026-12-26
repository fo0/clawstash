import type { StartRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { OldView } from '../shared/OldView';

export function TableScreen({ route }: { route: StartRoute }) {
  return (
    <Screen title="Table">
      <OldView name="Table" route={route} />
    </Screen>
  );
}
