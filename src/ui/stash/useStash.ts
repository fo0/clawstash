import { useEffect, useRef } from 'react';
import { api, ApiHttpError, isNotFoundError } from '../../api';
import type { StashContext } from '../../knowledge-types';
import type { Stash, StashFile, UpdateStashInput, WrittenStash } from '../../types';
import {
  forgetRecentView,
  recentViewOf,
  recordRecentView,
  syncRecentViewTitle,
} from '../../utils/recent-views';
import { getHere } from '../app/nav';
import type { StashRoute } from '../app/route';
import { setting } from '../app/setting';
import { put, refresh, useLoad } from '../app/useLoad';
import { go, replace, to } from '../app/useRoute';
import { fail, say } from '../app/toast';

/** What every tab gets. `context` is null until it is loaded, and when that failed. */
export interface TabProps {
  stash: Stash;
  context: StashContext | null;
  route: StashRoute;
  /** Counts the clicks on the names of files: another one, or the same once more. */
  wish: number;
}

const keyOf = (id: string) => `stash/${id}`;

/** The stash of the address and what belongs to it. */
export function useStash(route: StashRoute) {
  const { id } = route;
  const { data: stash, error, reload } = useLoad(keyOf(id), () => api.getStash(id));
  // The same key as the list beside the map.
  const around = useLoad(stash ? `${keyOf(stash.id)}/related` : null, () =>
    api.getRelated(stash!.id),
  );

  // A short id becomes the full one, and the answer goes with it.
  const full = stash?.id;
  useEffect(() => {
    if (!stash || !full || full === id) return;
    put(keyOf(full), stash);
    replace({ ...route, id: full });
  }, [stash, full, id, route]);

  const seen = useRef('');
  useEffect(() => {
    if (!stash) return;
    // Once for each time it is opened; Back is no new look.
    const { how, visit } = getHere();
    const look = `${stash.id} ${visit}`;
    if (how !== 'back' && seen.current !== look) recordRecentView(recentViewOf(stash));
    else syncRecentViewTitle(recentViewOf(stash));
    seen.current = look;
  }, [stash]);

  const gone = isNotFoundError(error);
  useEffect(() => {
    if (gone) forgetRecentView(id);
  }, [gone, id]);

  return {
    stash: gone ? undefined : stash,
    context: around.data ?? null,
    /** Nothing more will come: the band needs no place. */
    alone: !!around.error && !around.data,
    error,
    gone,
    /** A short id that fits several stashes. */
    unclear: error instanceof ApiHttpError && error.status === 400,
    reload,
  };
}

/** The file the address names, else the first one. */
export const fileOf = (stash: Stash, { file }: Pick<StashRoute, 'file'>): StashFile | undefined =>
  stash.files.find((it) => it.filename === file) ?? stash.files[0];

export const titleOf = (stash: Stash): string =>
  stash.name || stash.files[0]?.filename || 'Untitled';

// === Writing ===

/** Shows a new copy of a stash everywhere; every other answer is asked for again. */
export function showStash(stash: Stash): void {
  refresh();
  put(keyOf(stash.id), stash);
}

/**
 * Saves some fields and shows the answer. Throws what went wrong. State and
 * links alone write no new version, everything else does, metadata too:
 *
 *     const { check } = await saveStash(stash.id, { state: 'Runs 2.1' });
 */
export async function saveStash(id: string, input: UpdateStashInput): Promise<WrittenStash> {
  const answer = await api.updateStash(id, input);
  showStash(answer);
  return answer;
}

export async function archive(stash: Stash, archived: boolean): Promise<void> {
  try {
    showStash(await api.archiveStash(stash.id, archived));
    say(archived ? 'Archived' : 'Restored', { undo: () => void archive(stash, !archived) });
  } catch (error) {
    fail(error);
  }
}

export async function remove(stash: Stash): Promise<void> {
  try {
    await api.deleteStash(stash.id);
    forgetRecentView(stash.id);
    refresh();
    say(`Deleted ${titleOf(stash)}`);
    // Back would lead to a page that is gone.
    go(to.start(), { instead: true });
  } catch (error) {
    fail(error);
  }
}

// === Choices of this browser, shared by Page and Source ===

const ON_OFF = ['true', 'false'] as const;
/** Break long lines of code. The old GUI wrote the key only when it was switched. */
export const wrapLines = setting('clawstash-wrap-lines', ON_OFF);
export const lineNumbers = setting('clawstash-line-numbers', ON_OFF);
