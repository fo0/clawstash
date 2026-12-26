import type { StashQuery, StashQueryResponse, StashRow } from '../../../types';

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString();

/** Stash number `n`: the higher, the later it changed. */
export const row = (n: number, more: Partial<StashRow> = {}): StashRow => ({
  id: `id-${n}`,
  name: `Service ${n}`,
  sign: `Service ${n}`,
  description: `About ${n}`,
  tags: ['infra'],
  version: 1,
  archived: false,
  backup_enabled: false,
  created_at: day(n),
  updated_at: day(n),
  changed_at: day(n),
  total_size: n * 100,
  files: [],
  reads: n,
  state: '',
  state_by: '',
  ended: false,
  belongs: null,
  ...more,
});

/** Newest first, as the server sends them. */
export const rowsUpTo = (count: number) =>
  Array.from({ length: count }, (_, at) => row(count - at));

/** What `api.findStashes` answers for `stashes`; the cursor is the id of the last row. */
export function answer(stashes: readonly StashRow[], query: StashQuery): StashQueryResponse {
  const hits = stashes.filter(
    (it) =>
      (!query.ids || query.ids.includes(it.id)) &&
      (query.archived === undefined || it.archived === query.archived) &&
      (!query.tag || it.tags.includes(query.tag)) &&
      (!query.changed || !!it.change) &&
      (!query.ended || it.ended),
  );
  const from = query.after ? hits.findIndex(({ id }) => id === query.after) + 1 : 0;
  const to = from + (query.limit ?? 50);
  return {
    stashes: hits.slice(from, to),
    total: hits.length,
    next: to < hits.length ? hits[to - 1]!.id : null,
    since: day(0),
  };
}
