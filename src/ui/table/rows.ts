import { api } from '../../api';
import type { StashQuery, StashQueryResponse, StashRow } from '../../types';
import type { Order, Sort } from './order';

/** The rows loaded so far, from the first one on without a gap. */
export interface Rows {
  rows: StashRow[];
  /** All there are, loaded or not. */
  total: number;
  /** Where the next page begins; null when everything is here. */
  next: string | null;
  /** Rows that carry `change` changed after this date. */
  since: string;
}

export const FIRST_PAGE = 100;
const PAGE = 200;
/** What the server takes. */
const MAX_IDS = 100;

const start = (page: StashQueryResponse): Rows => ({
  rows: page.stashes,
  total: page.total,
  next: page.next,
  since: page.since ?? '',
});

/**
 * Puts the next page behind the others. A row that was changed since it was
 * shown can come again further down; then the new one counts.
 */
export function join(old: Rows, page: StashQueryResponse): Rows {
  const again = new Set(page.stashes.map(({ id }) => id));
  const rows = [...old.rows.filter(({ id }) => !again.has(id)), ...page.stashes];
  return { rows, total: page.total, next: page.next, since: page.since ?? old.since };
}

export const loadPage = (after: string, query: StashQuery, signal?: AbortSignal) =>
  api.findStashes({ ...query, since: 'seen', after, limit: PAGE }, signal);

/** The table calls the short name just "name". */
const asked = ({ sort, dir }: Order) => ({ sort: sort === 'name' ? 'sign' : sort, dir }) as const;

/** The first `count` rows, or all of `ids`. */
export async function loadRows(
  query: StashQuery,
  order: Order,
  count: number,
  ids?: readonly string[],
): Promise<Rows> {
  const first: StashQuery = { ...query, ...asked(order), since: 'seen' };
  if (ids) return loadIds(first, order, ids);
  const limit = count > FIRST_PAGE ? PAGE : FIRST_PAGE;
  let all = start(await api.findStashes({ ...first, limit }));
  while (all.next && all.rows.length < count) all = join(all, await loadPage(all.next, query));
  return all;
}

const chunks = (ids: readonly string[]) =>
  Array.from({ length: Math.ceil(ids.length / MAX_IDS) }, (_, at) =>
    ids.slice(at * MAX_IDS, (at + 1) * MAX_IDS),
  );

async function loadIds(query: StashQuery, order: Order, ids: readonly string[]): Promise<Rows> {
  const parts = await Promise.all(
    // An empty list too: its answer says since when things count as changed.
    (ids.length ? chunks(ids) : [[]]).map((part) =>
      api.findStashes({ ...query, ids: part, limit: MAX_IDS }),
    ),
  );
  const rows = parts.flatMap(({ stashes }) => stashes);
  return {
    // One answer is sorted already.
    rows: parts.length > 1 ? rows.sort(comparer(order)) : rows,
    total: rows.length,
    next: null,
    since: parts[0]?.since ?? '',
  };
}

/** How a few stashes stand right now, without counting as read. */
export const loadNow = async (ids: readonly string[]): Promise<StashRow[]> =>
  (await loadIds({}, { sort: 'changed', dir: 'desc' }, ids)).rows;

const NAMES = new Intl.Collator('en', { numeric: true });
const KEYS: Record<Exclude<Sort, 'name'>, (row: StashRow) => string | number> = {
  changed: (row) => row.changed_at,
  created: (row) => row.created_at,
  size: (row) => row.total_size,
  reads: (row) => row.reads,
};

/** The order of the server (`list-query.ts`), for a list that takes several requests. */
export function comparer({ sort, dir }: Order): (a: StashRow, b: StashRow) => number {
  const compare = (a: StashRow, b: StashRow): number => {
    if (sort === 'name') return NAMES.compare(a.sign, b.sign);
    const x = KEYS[sort](a);
    const y = KEYS[sort](b);
    return x < y ? -1 : x > y ? 1 : 0;
  };
  const sign = dir === 'asc' ? 1 : -1;
  return (a, b) => sign * compare(a, b) || (a.id < b.id ? -1 : 1);
}

/** Changes rows by id; null takes one out. The count follows. */
export function withChanges(old: Rows, change: (row: StashRow) => StashRow | null): Rows {
  const rows = old.rows.flatMap((row) => change(row) ?? []);
  return { ...old, rows, total: old.total - (old.rows.length - rows.length) };
}
