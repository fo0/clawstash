import { OldView } from '../shared/OldView';
import type { TabProps } from './useStash';

export function SourceTab({ route }: TabProps) {
  return <OldView name="Source" route={route} />;
}
