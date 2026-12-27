import { Seg } from '../shared/Seg';
import { change } from './address';

/** The hits as a list or on the map; at the same place in both. */
export function ViewSwitch({ view }: { view: 'list' | 'map' }) {
  return (
    <Seg
      small
      label="View"
      value={view}
      options={[
        { value: 'list', label: 'List' },
        { value: 'map', label: 'Map', title: 'The hits on the map', beta: true },
      ]}
      onChange={(next) => change({ view: next === 'map' ? 'map' : '' })}
    />
  );
}
