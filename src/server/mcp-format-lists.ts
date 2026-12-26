/** Answers of `list_stashes` and `search_stashes`, by the rules of `mcp-format.ts`. */
import type { AnswerRow, StashExtras } from '../knowledge-types';
import type { SearchPlace, SearchStashItem, SearchStashesResult, StashListItem } from './db-types';
import { dropEmpty, shorten } from './mcp-format';
import type { Fields, ShortIds } from './mcp-format';
import { changeFields, ownState, rowFields } from './mcp-format-knowledge';

/** Longest description or state in a list or search result, ellipsis included. */
export const LIST_DESCRIPTION_MAX = 160;
/** File names named per list item; more are given as `file_count`. */
export const LIST_FILES_MAX = 5;
/** Hits of a search with places; the others are named only. */
export const FULL_HITS = 5;
/** Of the best hit; the others have one. */
const BEST_HIT_PLACES = 2;

/** Full stash ID to what is known beyond the content (`Knowledge.describe`). */
export type Extras = ReadonlyMap<string, StashExtras>;

function itemFields(stash: StashListItem, shortIds: ShortIds, extras?: StashExtras): Fields {
  const state = ownState(extras);
  return dropEmpty({
    id: shortIds.get(stash.id) ?? stash.id,
    name: stash.name,
    // What an agent wrote about now says more than what the page is for.
    state: state && shorten(state, LIST_DESCRIPTION_MAX),
    description: state ? undefined : shorten(stash.description, LIST_DESCRIPTION_MAX),
    archived: stash.archived || undefined,
    ended: (extras?.ended && !stash.archived) || undefined,
  });
}

function fileNames(stash: StashListItem): Fields {
  const names = stash.files.map((f) => f.filename);
  return {
    files: names.slice(0, LIST_FILES_MAX),
    ...(names.length > LIST_FILES_MAX ? { file_count: names.length } : {}),
  };
}

const updated = (at: string): Fields => (at ? { updated: at.slice(0, 10) } : {});

export function formatList(
  result: { stashes: StashListItem[]; total: number },
  shortIds: ShortIds,
  extras: Extras = new Map(),
): Fields {
  return {
    total: result.total,
    stashes: result.stashes.map((stash) => ({
      ...itemFields(stash, shortIds, extras.get(stash.id)),
      ...dropEmpty({ tags: stash.tags }),
      ...updated(stash.updated_at),
      ...fileNames(stash),
    })),
  };
}

/** `list_stashes` with `since`: what is new in each stash instead of what it is about. */
export function formatChanges(
  result: { stashes: StashListItem[]; total: number; since: string },
  shortIds: ShortIds,
  extras: Extras,
): Fields {
  return {
    since: result.since,
    total: result.total,
    stashes: result.stashes.map((stash) => {
      const known = extras.get(stash.id);
      const { description, ...item } = itemFields(stash, shortIds, known);
      const change = known?.change;
      return {
        ...item,
        ...(change?.kind === 'new' ? { description } : {}),
        ...(change && changeFields(change)),
        ...updated(known?.changed_at ?? stash.updated_at),
      };
    }),
  };
}

function placeFields(place: SearchPlace): Fields {
  return dropEmpty({
    line: `${place.file}:${place.line}`,
    heading: place.heading,
    text: place.text,
  });
}

/**
 * Where a hit matched. Name and tags need no snippet. Places name the files;
 * without any, the file names are given.
 */
function matchFields(hit: SearchStashItem, max: number): Fields {
  if (hit.places?.length) return { places: hit.places.slice(0, max).map(placeFields) };
  const { snippets } = hit;
  return {
    ...fileNames(hit),
    ...dropEmpty({
      snippet: snippets?.file_content ?? snippets?.filenames ?? snippets?.description,
    }),
  };
}

export interface SearchContext {
  shortIds: ShortIds;
  /** A tag or archive filter was set, so stashes outside it were not looked at. */
  filtered: boolean;
  extras?: Extras;
  /** Table rows that answer the search. */
  rows?: readonly AnswerRow[];
}

/** Rows and the first hits often are the answer; the other hits are only named. */
export function formatSearch(
  result: SearchStashesResult,
  { shortIds, filtered, extras = new Map(), rows = [] }: SearchContext,
): Fields {
  const note =
    result.match === 'any' && result.total > 0
      ? `No stash ${filtered ? 'with this filter ' : ''}holds all words; these hold at least one.`
      : undefined;
  return {
    total: result.total,
    ...dropEmpty({ note, rows: rows.map((row) => rowFields(row, shortIds)) }),
    stashes: result.stashes.map((stash, i) => {
      const known = extras.get(stash.id);
      const { state, description, ...named } = itemFields(stash, shortIds, known);
      const change = known?.change && changeFields(known.change);
      if (i >= FULL_HITS) return { ...named, ...change };
      return {
        ...named,
        ...dropEmpty({ state, description }),
        ...change,
        ...updated(stash.updated_at),
        ...matchFields(stash, i === 0 ? BEST_HIT_PLACES : 1),
      };
    }),
  };
}
