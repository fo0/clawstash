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
import { getHere, run, subscribe } from '../app/nav';
import type { StashRoute } from '../app/route';
import { setting } from '../app/setting';
import { put, refresh, useLoad, without } from '../app/useLoad';
import { back, go, replace, to } from '../app/useRoute';
import { fail, say } from '../app/toast';
import { useRelated } from './useRelated';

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
  const around = useRelated(stash?.id);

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
    alone: around.data
      ? around.data.total === 0 && around.data.ready !== false && !around.waited
      : !!around.error,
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
    say(archived ? 'Archived' : 'Unarchived', { undo: () => void archive(stash, !archived) });
  } catch (error) {
    fail(error);
  }
}

/**
 * Away from a stash that is gone: to where the reader came from, past other
 * entries of the same stash. Who has gone on meanwhile stays there.
 */
function leave(id: string, left: () => void): void {
  // Decided when it runs: the reader may have pressed Back at the same moment.
  const look = () => {
    const { route, from } = getHere();
    if (!('id' in route) || !id.startsWith(route.id)) {
      stop();
      // Once its page has left the screen, so Forward finds out.
      setTimeout(left);
    } else if (from) back();
    else go(to.start(), { instead: true });
  };
  const step = () => run(look);
  const stop = subscribe(step);
  step();
}

export async function remove(stash: Stash): Promise<void> {
  try {
    await api.deleteStash(stash.id);
    forgetRecentView(stash.id);
    const left = without(keyOf(stash.id));
    say(`Deleted ${titleOf(stash)}`);
    leave(stash.id, left);
  } catch (error) {
    fail(error);
  }
}

// === Choices of this browser, shared by Page and Source ===

const ON_OFF = ['true', 'false'] as const;
/** Break long lines of code. */
export const wrapLines = setting('clawstash-wrap-lines', ON_OFF);
export const lineNumbers = setting('clawstash-line-numbers', ON_OFF);
/**
 * The tab Page: one file that scrolls, as wide as suits it, in a narrow column or
 * over the whole width, or all files on pages of two columns.
 */
export const pageView = setting('clawstash_page_view', ['auto', 'single', 'full', 'split']);
export type PageView = ReturnType<typeof pageView.get>;
