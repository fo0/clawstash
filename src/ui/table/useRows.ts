import { useCallback, useEffect, useRef, useState } from 'react';
import type { StashRow } from '../../types';
import type { StartRoute } from '../app/route';
import { useLoad, type Loaded } from '../app/useLoad';
import { queryOf } from './queries';
import type { Order } from './order';
import { FIRST_PAGE, join, loadPage, loadRows, withChanges, type Rows } from './rows';

export interface RowList {
  /** Names the list; rows of another one stand here until its first answer is in. */
  key: string;
  data: Rows | undefined;
  /** How many the filter has; undefined until it is known. */
  total: number | undefined;
  /** The rows belong to the filter and order asked for. */
  settled: boolean;
  /** Why the rows are missing, incomplete or old. */
  error: Error | undefined;
  /** Says how many rows from the top are needed; Infinity for all. */
  want: (count: number) => void;
  /** Changes the rows here after the server has done so; null takes one out. */
  change: (change: (row: StashRow) => StashRow | null) => void;
  reload: () => void;
}

/**
 * The rows of the table: page behind page as they are needed, in one answer of
 * `useLoad`, so the way back finds all of them again. A refresh asks for as many
 * as there were; no page is loaded beside it.
 */
export function useRows(route: StartRoute, order: Order, favorites: ReadonlySet<string>): RowList {
  const { only, tag } = route;
  const { sort, dir } = order;
  // The stars are not in the key: one taken away keeps its place until the next refresh.
  const key = `table/${sort}/${dir}/${only}/${tag}`;
  const [asked, setAsked] = useState({ key, count: FIRST_PAGE });
  const count = asked.key === key ? asked.count : FIRST_PAGE;

  const loaded: Loaded<Rows> = useLoad<Rows>(key, () =>
    loadRows(
      queryOf(route),
      order,
      Math.max(count, loaded.data?.rows.length ?? 0),
      only === 'fav' ? [...favorites] : undefined,
    ),
  );
  const { data, busy, put, reload } = loaded;
  const [failed, setFailed] = useState<{ key: string; error: Error }>();
  const failure = failed?.key === key ? failed.error : undefined;

  const short = !!data?.next && data.rows.length < count;
  useEffect(() => {
    if (!data?.next || !short || busy || failure) return;
    const abort = new AbortController();
    loadPage(data.next, queryOf({ only, tag }), abort.signal).then(
      (page) => {
        if (abort.signal.aborted) return;
        const all = join(data, page);
        put(all);
        // Written to meanwhile: a row went to where we have been already.
        if (!all.next && all.rows.length !== all.total) reload();
      },
      (reason: unknown) => {
        if (abort.signal.aborted) return;
        setFailed({ key, error: reason instanceof Error ? reason : new Error(String(reason)) });
      },
    );
    return () => abort.abort();
  }, [data, short, busy, failure, key, only, tag, put, reload]);

  const [held, setHeld] = useState<{ key: string; filter: string; data: Rows }>();
  const filter = `${only}/${tag}`;
  if (data && held?.data !== data) setHeld({ key, filter, data });

  const now = useRef({ data, put });
  useEffect(() => {
    now.current = { data, put };
  });

  return {
    key: data ? key : (held?.key ?? key),
    data: data ?? held?.data,
    total: data?.total ?? (held?.filter === filter ? held.data.total : undefined),
    settled: !!data,
    error: loaded.error ?? failure,
    want: useCallback(
      (n: number) =>
        setAsked((old) => (old.key === key && old.count >= n ? old : { key, count: n })),
      [key],
    ),
    change: useCallback((change) => {
      const { data: rows, put: write } = now.current;
      if (!rows) return;
      const next = withChanges(rows, change);
      now.current.data = next;
      write(next);
    }, []),
    reload: useCallback(() => {
      setFailed(undefined);
      reload();
    }, [reload]),
  };
}
