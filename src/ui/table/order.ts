import type { StartRoute } from '../app/route';

/**
 * How the table is sorted. The address leads; without one it is the last order
 * of this browser.
 */
export const SORTS = ['name', 'changed', 'created', 'size', 'reads'] as const;
export type Sort = (typeof SORTS)[number];
export type Dir = 'asc' | 'desc';
export interface Order {
  sort: Sort;
  dir: Dir;
}

const KEY = 'clawstash_sort';

const known = (value: unknown): Sort | undefined => SORTS.find((sort) => sort === value);

const firstDir = (sort: Sort): Dir => (sort === 'name' ? 'asc' : 'desc');
const first = (sort?: Sort): Order | undefined => sort && { sort, dir: firstDir(sort) };

/** The GUI before #860 kept a bare word there; it is read until the first click on a head. */
function kept(): Order | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return undefined;
    if (!raw.startsWith('{')) return first(known(raw === 'updated' ? 'changed' : raw));
    const { sort, dir } = JSON.parse(raw) as Partial<Record<string, unknown>>;
    const order = first(known(sort));
    return order && (dir === 'asc' || dir === 'desc') ? { ...order, dir } : order;
  } catch {
    return undefined;
  }
}

export function orderOf({ sort, dir }: Pick<StartRoute, 'sort' | 'dir'>): Order {
  const asked = known(sort);
  // A direction belongs to the column it was given for.
  if (asked) return { sort: asked, dir: dir || firstDir(asked) };
  return kept() ?? { sort: 'changed', dir: 'desc' };
}

/** A click on a head: this column, or the other way round when it is the one. */
export function turned(order: Order, sort: Sort): Order {
  if (order.sort !== sort) return { sort, dir: firstDir(sort) };
  return { sort, dir: order.dir === 'asc' ? 'desc' : 'asc' };
}

export function keepOrder({ sort, dir }: Order): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ sort, dir }));
  } catch {
    // The address still has it.
  }
}
