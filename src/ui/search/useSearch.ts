import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import type { AnswerRow } from '../../knowledge-types';
import type { SearchHit, SearchResponse } from '../../types';
import { useLoad, type Loaded } from '../app/useLoad';
import { useSettled } from './useSettled';

/** Fills the largest window, so most searches need one answer. */
export const PAGE = 40;
/** The server gives 1,000 at once at most. */
const MOST_PAGES = 25;
/** Between two letters no question is worth asking. */
export const PAUSE_MS = 120;

export interface Hits {
  query: string;
  tag: string;
  /** Running ones and ended ones as they came, the best first. */
  stashes: SearchHit[];
  total: number;
  /** Undefined: there was no word to look for. */
  match: SearchResponse['match'];
  rows: AnswerRow[];
  /** The next page, 0 when all are here. */
  next: number;
}

const ask = (query: string, tag: string, page: number, limit: number, signal?: AbortSignal) =>
  api.searchStashes(query, { tag: tag || undefined, page, limit }, signal);

/** `asked`: how far down the server has answered, which is not how many are new. */
function append(hits: Hits, page: SearchResponse, asked: number): Hits {
  const known = new Set(hits.stashes.map(({ id }) => id));
  return {
    ...hits,
    stashes: [...hits.stashes, ...page.stashes.filter(({ id }) => !known.has(id))],
    total: page.total,
    next: asked < page.total ? asked / PAGE + 1 : 0,
  };
}

/** The first page, or as many hits as were there: in one question, while it holds them. */
async function loadHits(query: string, tag: string, count = 1): Promise<Hits> {
  const limit = Math.min(MOST_PAGES, Math.ceil(Math.max(count, 1) / PAGE)) * PAGE;
  const first = await ask(query, tag, 1, limit);
  const { match, rows = [] } = first;
  let hits = append({ query, tag, stashes: [], total: 0, match, rows, next: 1 }, first, limit);
  for (let page = 2; hits.next && hits.stashes.length < count; page++) {
    hits = append(hits, await ask(query, tag, page, limit), page * limit);
  }
  return hits;
}

export interface SearchList {
  /** Those of the search before stay until the new ones are there. */
  hits: Hits | undefined;
  /** `hits` answer what is asked now. */
  settled: boolean;
  error: Error | undefined;
  more: () => void;
  reload: () => void;
}

/**
 * The hits of what stands in the field. Every search has an answer of its own
 * under its own key, so a late one can never take the place of a newer one, and
 * the way back shows it at once. `count`: how many were there when it was left.
 */
export function useSearch(typed: string, tag: string, count: number): SearchList {
  const query = useSettled(typed, PAUSE_MS);
  const key = typed && query ? `search/${tag}/${query}` : null;
  const loaded: Loaded<Hits> = useLoad(key, () =>
    loadHits(query, tag, Math.max(count, loaded.data?.stashes.length ?? 0)),
  );
  const { data, busy, put, reload } = loaded;

  const [wanted, setWanted] = useState({ key, more: false });
  const [failed, setFailed] = useState<{ key: string; error: Error }>();
  const failure = failed?.key === key ? failed.error : undefined;
  const more = wanted.key === key && wanted.more;
  useEffect(() => {
    if (!key || !data?.next || !more || busy || failure) return;
    const abort = new AbortController();
    const load = async () => {
      const page = await ask(data.query, data.tag, data.next, PAGE, abort.signal);
      const all = append(data, page, data.next * PAGE);
      // Written to meanwhile: a hit went to where we have been already.
      const lost = !all.next && all.stashes.length !== all.total && !abort.signal.aborted;
      return lost ? loadHits(data.query, data.tag, all.total) : all;
    };
    load().then(
      (all) => {
        if (abort.signal.aborted) return;
        setWanted({ key, more: false });
        put(all);
      },
      (reason: unknown) => {
        if (abort.signal.aborted) return;
        setFailed({ key, error: reason instanceof Error ? reason : new Error(String(reason)) });
      },
    );
    return () => abort.abort();
  }, [data, more, busy, failure, key, put]);

  const [held, setHeld] = useState<Hits>();
  if (data && held !== data) setHeld(data);
  if (!typed && held) setHeld(undefined);

  return {
    hits: typed ? (data ?? held) : undefined,
    settled: !!data && query === typed,
    error: loaded.error ?? failure,
    more: useCallback(
      () => setWanted((old) => (old.key === key && old.more ? old : { key, more: true })),
      [key],
    ),
    reload: useCallback(() => {
      setFailed(undefined);
      // After a failed page the hits are there: the page is asked for again.
      if (!failure) reload();
    }, [reload, failure]),
  };
}
