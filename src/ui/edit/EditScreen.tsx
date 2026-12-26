import type { EditRoute, NewRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { OldView } from '../shared/OldView';

export function EditScreen({ route }: { route: EditRoute | NewRoute }) {
  const name = route.screen === 'new' ? 'New stash' : 'Edit';
  return (
    <Screen title={name}>
      <OldView name={name} route={route} />
    </Screen>
  );
}
