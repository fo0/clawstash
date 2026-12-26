import { OldView } from '../shared/OldView';
import type { TabProps } from './useStash';

export function BelongsTab({ route }: TabProps) {
  return <OldView name="Belongs together" route={route} />;
}
