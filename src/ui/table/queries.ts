import type { StashQuery, StashRow } from '../../types';
import type { Only, StartRoute } from '../app/route';

type Filter = Pick<StartRoute, 'only' | 'tag'>;

export const WORDS: Record<Only, string> = {
  changed: 'Changed',
  fav: 'Favorites',
  ended: 'Ended',
  archived: 'Archived',
};

/** Archived ones are left out of "All" and of a tag only; the rest says what it means. */
const QUERIES: Record<Only | '', StashQuery> = {
  '': { archived: false },
  changed: { changed: true },
  fav: {},
  ended: { ended: true },
  archived: { archived: true },
};

export const queryOf = ({ only, tag }: Filter): StashQuery => ({
  ...QUERIES[only],
  ...(tag && { tag }),
});

/** The active filter in words, '' for none. */
export const wordOf = ({ only, tag }: Filter): string =>
  [only && WORDS[only], tag].filter(Boolean).join(' · ');

/** Whether a row still belongs into the list after it was archived or brought back. */
export function fits({ only }: Filter, row: Pick<StashRow, 'archived'>): boolean {
  if (only === 'archived') return row.archived;
  return only !== '' || !row.archived;
}
