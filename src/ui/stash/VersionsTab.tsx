import { OldView } from '../shared/OldView';
import type { TabProps } from './useStash';

export function VersionsTab({ route }: TabProps) {
  return <OldView name="Versions" route={route} />;
}
