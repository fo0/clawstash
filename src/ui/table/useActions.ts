import { useMemo, useRef, useEffect, useState } from 'react';
import { api, isNotFoundError } from '../../api';
import type { StashRow } from '../../types';
import { copyToClipboard } from '../../utils/clipboard';
import { pluralize } from '../../utils/format';
import { buildStashUrl } from '../../utils/stash-url';
import { useApp } from '../app/store';
import { fail, say } from '../app/toast';
import { refresh } from '../app/useLoad';
import type { StartRoute } from '../app/route';
import { fits } from './queries';
import { each, type Outcome } from './many';
import { loadNow } from './rows';
import type { RowList } from './useRows';

export interface Actions {
  star: (row: StashRow) => void;
  copyLink: (row: StashRow) => void;
  /** These return the ids that need nothing more: they worked, or somebody else deleted them. */
  archive: (rows: readonly StashRow[], on: boolean) => Promise<string[]>;
  tag: (rows: readonly StashRow[], tag: string) => Promise<string[]>;
  remove: (rows: readonly StashRow[]) => Promise<string[]>;
}

/** One stash by its name, more as a number. */
const nameOf = (rows: readonly StashRow[], ids: readonly string[]): string =>
  ids.length === 1
    ? (rows.find(({ id }) => id === ids[0])?.sign ?? '1 stash')
    : pluralize(ids.length, 'stash', 'stashes');

/** What can be done to rows. Changes the list here, says what happened, offers the way back. */
export function useActions(route: StartRoute, list: Pick<RowList, 'change' | 'reload'>) {
  const { favorites, toggleFavorite } = useApp();
  /** "Archiving 12 of 300" while a longer run is on its way. */
  const [progress, setProgress] = useState('');
  const latest = useRef({ route, list, favorites, toggleFavorite });
  useEffect(() => {
    latest.current = { route, list, favorites, toggleFavorite };
  });

  const actions = useMemo<Actions>(() => {
    const run = async (
      word: string,
      rows: readonly StashRow[],
      one: (row: StashRow) => Promise<unknown>,
    ): Promise<Outcome> => {
      const step = (n: number) => rows.length > 1 && setProgress(`${word} ${n} of ${rows.length}`);
      step(0);
      const outcome = await each(rows, one, step);
      setProgress('');
      return outcome;
    };
    /** `what`: "archived", as in "2 of 5 not archived". */
    const report = ({ done, failed, gone, reason }: Outcome, what: string) => {
      if (failed.length === 0) return;
      latest.current.list.change((row) => (gone.includes(row.id) ? null : row));
      const all = done.length + failed.length;
      fail(`${all > 1 ? `${failed.length} of ${all} not` : 'Not'} ${what}: ${reason}`);
      latest.current.list.reload();
    };

    const setArchived = async (rows: readonly StashRow[], on: boolean) => {
      const word = on ? 'archived' : 'unarchived';
      const outcome = await run(on ? 'Archiving' : 'Unarchiving', rows, ({ id }) =>
        api.archiveStash(id, on),
      );
      const done = new Set(outcome.done);
      latest.current.list.change((row) => {
        if (!done.has(row.id)) return row;
        const next = { ...row, archived: on };
        return fits(latest.current.route, next) ? next : null;
      });
      report(outcome, word);
      return outcome;
    };
    const archive: Actions['archive'] = async (rows, on) => {
      const { done, gone } = await setArchived(rows, on);
      if (done.length === 0) return gone;
      say(`${on ? 'Archived' : 'Unarchived'} ${nameOf(rows, done)}`, {
        undo: () => {
          const back = rows.filter(({ id }) => done.includes(id));
          // The server knows where they belong.
          void setArchived(back, !on).then(() => latest.current.list.reload());
        },
      });
      return [...done, ...gone];
    };

    /** Tags are written as a whole, so they are read anew: an agent may have added some. */
    const setTags = async (
      ids: readonly string[],
      word: string,
      what: string,
      change: (tags: string[]) => string[],
    ) => {
      let now: StashRow[];
      try {
        now = await loadNow(ids);
      } catch (error) {
        fail(error);
        return undefined;
      }
      const other = now.filter(({ tags }) => change(tags).length !== tags.length);
      const outcome = await run(word, other, async ({ id, tags: old }) => {
        const { tags, version, updated_at } = await api.updateStash(id, { tags: change(old) });
        latest.current.list.change((row) =>
          row.id === id ? { ...row, tags, version, updated_at } : row,
        );
      });
      const gone = ids.filter((id) => !now.some((row) => row.id === id));
      outcome.failed.push(...gone);
      outcome.gone.push(...gone);
      if (gone.length) outcome.reason ||= 'Stash not found';
      report(outcome, what);
      refresh('tags');
      return outcome;
    };
    const tag: Actions['tag'] = async (rows, name) => {
      const ids = rows.map(({ id }) => id);
      const outcome = await setTags(ids, 'Tagging', `tagged ${name}`, (tags) =>
        tags.includes(name) ? tags : [...tags, name],
      );
      if (!outcome) return [];
      const { done, failed, gone } = outcome;
      if (done.length) {
        say(`Tagged ${nameOf(rows, done)} with ${name}`, {
          undo: () => {
            void setTags(done, 'Untagging', `untagged ${name}`, (tags) =>
              tags.filter((it) => it !== name),
            );
          },
        });
      } else if (failed.length === 0) {
        say(`Tagged with ${name} already`);
      }
      return ids.filter((id) => !failed.includes(id) || gone.includes(id));
    };

    const remove: Actions['remove'] = async (rows) => {
      const outcome = await run('Deleting', rows, ({ id }) =>
        api.deleteStash(id).catch((error: unknown) => {
          // Somebody else was faster.
          if (!isNotFoundError(error)) throw error;
        }),
      );
      const { done } = outcome;
      const gone = new Set(done);
      latest.current.list.change((row) => (gone.has(row.id) ? null : row));
      done
        .filter((id) => latest.current.favorites.has(id))
        .forEach((id) => latest.current.toggleFavorite(id));
      if (done.length) say(`Deleted ${nameOf(rows, done)}`);
      report(outcome, 'deleted');
      refresh('count');
      return done;
    };

    return {
      star: ({ id }) => latest.current.toggleFavorite(id),
      copyLink: ({ id }) =>
        void copyToClipboard(buildStashUrl(location.origin, id)).then((copied) =>
          copied ? say('Copied link') : fail('The browser did not allow to copy'),
        ),
      archive,
      tag,
      remove,
    };
  }, []);

  return { actions, progress };
}
