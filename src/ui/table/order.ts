import type { StartRoute } from '../app/route';

/**
 * How the table is sorted. The address leads; without one it is the last order
 * of this browser, kept under the key and with the words of the GUI before
 * #860, which still reads it. That one knows no direction and no "Read".
 */
export const SORTS = ['name', 'changed', 'created', 'size', 'reads'] as const;
export type Sort = (typeof SORTS)[number];
export type Dir = 'asc' | 'desc';
export interface Order {
  sort: Sort;
  dir: Dir;
}

const KEY = 'clawstash_sort';
/** What the date column was called there. */
const UPDATED = 'updated';

const known = (value: string | null): Sort | undefined =>
  value === UPDATED ? 'changed' : SORTS.find((sort) => sort === value);

const firstDir = (sort: Sort): Dir => (sort === 'name' ? 'asc' : 'desc');

function kept(): Sort | undefined {
  try {
    return known(localStorage.getItem(KEY));
  } catch {
    return undefined;
  }
}

export function orderOf({ sort, dir }: Pick<StartRoute, 'sort' | 'dir'>): Order {
  const asked = known(sort);
  const by = asked ?? kept() ?? 'changed';
  return { sort: by, dir: (asked && dir) || firstDir(by) };
}

/** A click on a head: this column, or the other way round when it is the one. */
export function turned(order: Order, sort: Sort): Order {
  if (order.sort !== sort) return { sort, dir: firstDir(sort) };
  return { sort, dir: order.dir === 'asc' ? 'desc' : 'asc' };
}

export function keepOrder({ sort }: Order): void {
  if (sort === 'reads') return;
  try {
    localStorage.setItem(KEY, sort === 'changed' ? UPDATED : sort);
  } catch {
    // The address still has it.
  }
}
