import { OldView } from '../shared/OldView';
import type { TabProps } from './useStash';

export function DetailsTab({ route }: TabProps) {
  return <OldView name="Details" route={route} />;
}
