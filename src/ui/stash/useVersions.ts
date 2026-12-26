import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import type { Stash, StashVersion, StashVersionListItem } from '../../types';
import { formatBytes } from '../../utils/format';
import { getHere } from '../app/nav';
import { fail, say } from '../app/toast';
import { useLoad } from '../app/useLoad';
import { replace } from '../app/useRoute';
import { some } from '../shared/count';
import { day, full } from '../shared/when';
import {
  changeOf,
  fieldsOf,
  pairsOf,
  sizeOf,
  versionOf,
  type Comparison,
  type FileChange,
} from './comparison';
import { showStash } from './useStash';

/** Rows of the first request, and how many more each time. */
const FIRST = 100;
const MORE = 200;

/** The versions, newest first, as many as the reader has come to and `need` at least. */
export function useVersionList(stash: Stash, need: number) {
  const reach = stash.version - need + 2;
  const [limit, setLimit] = useState(FIRST);
  // A version of the address may stand far down.
  if (need > 0 && reach > limit) setLimit(Math.ceil(reach / FIRST) * FIRST);
  const key = `stash/${stash.id}/versions/${limit}`;
  const { data, error, reload } = useLoad(key, () => api.getVersions(stash.id, limit));
  // The rows stay while a longer list is on its way.
  const [last, setLast] = useState(data);
  if (data && data !== last) setLast(data);
  const list = data ?? last;
  const complete = !!data && data.length < limit;
  const more = useCallback(() => {
    if (data && data.length >= limit) setLimit(limit + MORE);
  }, [data, limit]);
  return { list, complete, more, error, reload };
}

const KEEP = 8;

/**
 * Loads versions by number. Old ones never change, so each is asked for once
 * while the tab stands; the newest is the stash itself.
 */
export function useVersions(stash: Stash) {
  const [live, setLive] = useState(stash);
  // Asked for again when the window gets the focus: the same text is not compared twice.
  const sign = (it: Stash) => JSON.stringify([it.version, it.updated_at, it.metadata]);
  if (live !== stash && sign(live) !== sign(stash)) setLive(stash);
  const newest = useMemo(() => versionOf(live), [live]);
  const kept = useRef(new Map<number, StashVersion>());
  const { id } = stash;

  const load = useCallback(
    async (n: number) => {
      const old = kept.current.get(n) ?? (await api.getVersion(id, n));
      kept.current.delete(n);
      kept.current.set(n, old);
      if (kept.current.size > KEEP) kept.current.delete(kept.current.keys().next().value!);
      return old;
    },
    [id],
  );
  return { newest, load };
}
type Versions = ReturnType<typeof useVersions>;

/** One version, 0 for none. */
export function useVersion({ newest, load }: Versions, n: number) {
  const own = n === newest.version;
  const key = n > 0 && !own ? `stash/${newest.stash_id}/v/${n}` : null;
  const { data, error, reload } = useLoad(key, () => load(n));
  return { data: own ? newest : data, error: own ? undefined : error, reload };
}

/** Compared at once up to this many characters, else file by file between the frames. */
const AT_ONCE = 500_000;
const isChange = (it: FileChange | null): it is FileChange => it !== null;

/** What differs; undefined while a side is missing or a long text is being compared. */
export function useComparison(
  old: StashVersion | undefined,
  now: StashVersion | undefined,
): Comparison | undefined {
  const long = !!old && !!now && sizeOf(old) + sizeOf(now) > AT_ONCE;
  const quick = useMemo(
    () =>
      old && now && !long
        ? { fields: fieldsOf(old, now), files: pairsOf(old, now).map(changeOf).filter(isChange) }
        : undefined,
    [old, now, long],
  );
  const [late, setLate] = useState<{ old: StashVersion; now: StashVersion; is: Comparison }>();
  useEffect(() => {
    if (!old || !now || !long) return;
    const files: FileChange[] = [];
    let left: ReturnType<typeof pairsOf> | null = null;
    const step = () => {
      left ??= pairsOf(old, now);
      const pair = left.shift();
      if (!pair) return setLate({ old, now, is: { fields: fieldsOf(old, now), files } });
      const change = changeOf(pair);
      if (change) files.push(change);
      timer = setTimeout(step);
    };
    let timer = setTimeout(step);
    return () => clearTimeout(timer);
  }, [old, now, long]);
  return quick ?? (late?.old === old && late?.now === now ? late?.is : undefined);
}

// === Words ===

/** "23 Dec, 11:18"; the list has no room for more. */
export const moment = (iso: string): string => `${day(iso)}, ${full(iso).slice(-5)}`;

const VIA: Record<string, string> = { mcp: 'MCP', api: 'REST', ui: 'Web' };
export const writerOf = ({ written_by: by }: StashVersionListItem): string =>
  by ? (VIA[by] ?? by) : '';

const signed = (n: number, text: string) => `${n > 0 ? '+' : '−'}${text}`;

/** What the rows of the list alone say about a change, the most telling first. */
export function changeWords(
  item: StashVersionListItem,
  older: StashVersionListItem | undefined,
): string[] {
  if (!older) return item.version === 1 ? [formatBytes(item.total_size)] : [];
  const files = item.file_count - older.file_count;
  const size = item.total_size - older.total_size;
  return [
    files && signed(files, some(Math.abs(files), 'file')),
    size && signed(size, formatBytes(Math.abs(size))),
    item.name !== older.name && 'renamed',
    item.description !== older.description && 'description',
  ].filter((it): it is string => !!it);
}

/** "5-7" or "7" of the address as numbers, the older one first; 0 = not given. */
export function pickOf(v: string): { from: number; at: number } {
  const [a = 0, b = 0] = v.split('-').map(Number);
  if (!b || a === b) return { from: 0, at: a };
  return { from: Math.min(a, b), at: Math.max(a, b) };
}

// === Restore ===

/** Shows the version just written, if the reader is still here. */
function follow(stash: Stash): void {
  showStash(stash);
  const { route } = getHere();
  if (route.screen === 'stash' && route.id === stash.id && route.tab === 'versions') {
    replace({ ...route, v: String(stash.version) });
  }
}

/** Writes an old version as the newest one. Nothing is lost, so it takes one click. */
export async function restore(id: string, version: number): Promise<void> {
  try {
    const now = await api.restoreVersion(id, version);
    follow(now);
    say(`Restored v${version} as v${now.version}`, { undo: () => void undo(now) });
  } catch (error) {
    fail(error);
  }
}

async function undo({ id, version }: Stash): Promise<void> {
  try {
    // Somebody may have written since; that must not go with it.
    const live = await api.getStash(id);
    if (live.version !== version) {
      showStash(live);
      return fail(`Not undone: v${live.version} was written since`);
    }
    follow(await api.restoreVersion(id, version - 1));
    say(`Back to v${version - 1}`);
  } catch (error) {
    fail(error);
  }
}
