import { OldView } from '../shared/OldView';
import type { TabProps } from './useStash';

export function ChangesTab({ route }: TabProps) {
  return <OldView name="Changes" route={route} />;
}
