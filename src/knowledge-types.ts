/**
 * What the server knows about stashes beyond their content: links set by an
 * agent, ties read from the text, what changed since a date, the map.
 *
 * Shared by server and client, so this file has types only and no imports.
 */

/** Which side writes a state: an agent, or the page's own first sentence. */
export type StateSource = 'agent' | 'page' | '';

// === Links: set by an agent, never derived ===

export type LinkKind = 'part_of' | 'see' | 'replaces';

export interface LinkInput {
  /** Full or short stash ID. */
  to: string;
  as: LinkKind;
}

export interface StashLink extends LinkInput {
  /** Name of the stash the link leads to. */
  name: string;
}

// === Ties: links plus what the text says ===

/** One related stash, seen from the stash that was asked for. */
export interface Tie {
  id: string;
  name: string;
  /** Short name: what differs from the other names in the store. */
  sign: string;
  /** Why the two belong together, in words ("both on keycloak"). */
  why: string;
  /** 0 to 1; a link of an agent is 1. */
  weight: number;
  by: 'agent' | 'text';
  ended: boolean;
  state: string;
  /** Newest change of one of its files. */
  updated: string;
  /** Changed since "seen until". */
  changed: boolean;
}

/** The stash another one hangs on, with the reason. */
export interface BelongsTo {
  id: string;
  sign: string;
  why: string;
}

/** Everything around one stash. */
export interface StashContext {
  /**
   * False while the index is being built after an update or import, of the store
   * or of this stash. Then `related` and `belongs` may lack something: an empty
   * list does not mean that nothing belongs to the stash.
   */
  ready: boolean;
  related: Tie[];
  /** Number of ties before `related` was cut. */
  total: number;
  belongs: BelongsTo | null;
  changed: ChangedStash | null;
}

// === What changed since a date ===

export interface ChangedValue {
  label: string;
  old: string;
  now: string;
}

export interface ChangedStash {
  id: string;
  name: string;
  sign: string;
  kind: 'new' | 'changed';
  /** Time of the newest change. */
  at: string;
  /** Version that was live at the date; `null` for a new stash or when unknown. */
  from: number | null;
  to: number;
  values: ChangedValue[];
  /** Changed values beyond `values`. */
  more: number;
  state: string;
  /** ID of the main stash it belongs to. */
  main: string | null;
  /** Place of the first change; without a line in a file that has none to show. */
  file?: string;
  line?: number;
  /** Files that are gone since. */
  removed?: string[];
}

// === Fields a stash gains in lists ===

export interface StashExtras {
  sign: string;
  state: string;
  state_by: StateSource;
  /** When one of its files last changed or went. */
  changed_at: string;
  reads: number;
  /** Archived, replaced by another stash, or named so. */
  ended: boolean;
  belongs: BelongsTo | null;
  /** Only when asked with a date, and only for a stash that changed since. */
  change?: ChangedStash;
}

// === Table rows as answers ===

/** A row of a Markdown table that answers a search. */
export interface AnswerRow {
  id: string;
  name: string;
  sign: string;
  file: string;
  /** 1-based line in the stored file. */
  line: number;
  section: string;
  head: string[];
  cells: string[];
  updated: string;
  ended: boolean;
}

/** Another stash that still says an older version than the one just written. */
export interface CheckRow {
  id: string;
  name: string;
  says: string;
  file: string;
  line: number;
}

// === Map and activity ===

/** A main stash on the map. */
export interface MapSign {
  id: string;
  name: string;
  sign: string;
  /** 0 to 19: row by row on 5 columns and 4 rows. */
  cell: number;
  size: 1 | 2 | 3;
  state: string;
  state_by: StateSource;
  updated: string;
  /** Running stashes that hang on it, the closest first, at most 5. */
  leaves: { id: string; sign: string; name: string; why: string }[];
  /** Running stashes that hang on it beyond `leaves`. */
  more: number;
  /** Ended stashes that hang on it; they are in neither `leaves` nor `more`. */
  ended: number;
}

/** A tie between two main stashes; `why` reads from `a`, `why_back` from `b`. */
export interface MapLine {
  a: string;
  b: string;
  weight: number;
  why: string;
  why_back: string;
}

export interface Overview {
  /**
   * False while the index is being built after an update or import, and until the
   * main stashes have places. Then only totals, changes and tags are filled.
   */
  ready: boolean;
  /** Moment of this answer; what `seen` is set to. */
  as_of: string;
  since: string;
  total: number;
  ended: number;
  changed: ChangedStash[];
  changed_total: number;
  /**
   * Set when the map was asked for a number of days: `mains`, `lines` and `loose`
   * then hold only stashes that changed since `from`, `inside` running ones. All
   * else counts the whole store. `older` is there for `auto` alone: so many of
   * those inside changed before `from`.
   */
  window: { days: number; from: string; inside: number; older?: number } | null;
  mains: MapSign[];
  lines: MapLine[];
  /**
   * Running stashes that hang on no main stash, newest change first; `more` counts
   * those beyond `items`. Every running stash (of the window) is a main stash, hangs on one, or is here.
   */
  loose: { items: { id: string; sign: string; name: string }[]; more: number };
  tags: { tag: string; count: number }[];
}

/** The map of one time, as in `Overview`; the stashes are named in `MapLevels`. */
export interface MapLevel {
  /** Null for all time. */
  window: Overview['window'];
  mains: (Pick<MapSign, 'id' | 'cell' | 'size' | 'more' | 'ended'> & {
    leaves: { id: string; why: string }[];
  })[];
  lines: MapLine[];
  loose: { items: string[]; more: number };
  /** The main stash that a changed one hangs on here, by the ID of the changed one. */
  homes: Record<string, string>;
}

/**
 * The map at every time it can look at (`MAP_TIMES`), from all time to one day. Of a
 * search it holds the hits alone, and so do `total`, `ended` and `changed`.
 */
export interface MapLevels extends Omit<Overview, 'window' | 'mains' | 'lines' | 'loose' | 'tags'> {
  /**
   * With a search only, as in its list: `any` when no stash has all words. Absent
   * when there was no word to look for.
   */
  match?: 'all' | 'any';
  /** Every stash named in `levels`. */
  names: Record<string, { sign: string; name: string }>;
  /** What the signs say, for each that is a main stash somewhere. */
  signs: Record<string, Pick<MapSign, 'state' | 'state_by' | 'updated'>>;
  /** Empty until `ready`. */
  levels: MapLevel[];
}

export interface Activity {
  since: string;
  days: { day: string; reads: number; writes: number }[];
  clients: { name: string; via: 'mcp' | 'api' | 'ui'; reads: number; writes: number }[];
  top: { id: string; sign: string; reads: number }[];
}
