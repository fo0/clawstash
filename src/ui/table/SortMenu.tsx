import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import type { Order, Sort } from './order';

const NAMES: [Sort, string][] = [
  ['changed', 'Updated'],
  ['created', 'Created'],
  ['name', 'Name'],
  ['size', 'Size'],
  ['reads', 'Read'],
];

/** The heads of the table, for the phone, which has none. */
export function SortMenu({ order, onSort }: { order: Order; onSort: (sort: Sort) => void }) {
  return (
    <Menu
      label="Sort"
      side="right"
      button={(props) => (
        <button {...props} className="t-ib">
          <Icon name="sort" />
        </button>
      )}
    >
      {NAMES.map(([sort, name]) => (
        <MenuItem
          key={sort}
          on={order.sort === sort}
          hint={order.sort === sort ? <Icon name={order.dir === 'asc' ? 'up' : 'down'} /> : ''}
          onSelect={() => onSort(sort)}
        >
          {name}
        </MenuItem>
      ))}
    </Menu>
  );
}
