/**
 * What the MCP tools say about stashes beyond their content: state, links,
 * ties, changes, table rows, overview. By the rules of `mcp-format.ts`: no
 * empty field, short IDs, nothing twice.
 */
import type {
  AnswerRow,
  ChangedStash,
  ChangedValue,
  CheckRow,
  Overview,
  StashContext,
  StashExtras,
  StashLink,
  Tie,
} from '../knowledge-types';
import { dropEmpty, shorten } from './mcp-format';
import type { Fields, ShortIds } from './mcp-format';

const MAX_RELATED = 5;
/** Longest table row above the hits of a search. */
const MAX_ROW = 300;
/** Of the overview. */
const MAX_STATE = 120;
const MAX_CHANGED = 8;
const MAX_LOOSE = 20;

export const CHECK_HINT =
  'A hint, sometimes wrong: these may still say an older version. Look before you change anything.';
const BUILDING_NOTE =
  'The index is still being built, so the main stashes are missing. Use search_stashes, or call again in a minute.';

const shortId = (ids: ShortIds, id: string) => ids.get(id) ?? id;
const day = (iso: string) => iso.slice(0, 10);

// === One stash ===

/** The sentence an agent wrote, not one taken from the page. */
export function ownState(extras?: Pick<StashExtras, 'state' | 'state_by'>): string | undefined {
  return extras?.state_by === 'agent' ? extras.state : undefined;
}

const tieFields = (ids: ShortIds) => (tie: Pick<Tie, 'id' | 'name' | 'why'>) =>
  dropEmpty({ id: shortId(ids, tie.id), name: tie.name, why: tie.why });

/**
 * Links, the main stash it hangs on, and what else belongs to it, each other
 * stash once: `related` leaves out what `links` and `belongs` name.
 */
export function contextFields(
  { related, belongs }: StashContext,
  links: readonly StashLink[],
  ids: ShortIds,
): Fields {
  const linked = new Set(links.map(({ to }) => to));
  const home = belongs && !linked.has(belongs.id) ? belongs : null;
  return dropEmpty({
    links: links.map(({ to, as, name }) => ({ to: shortId(ids, to), as, name })),
    belongs: home && tieFields(ids)({ id: home.id, name: home.sign, why: home.why }),
    related: related
      .filter(({ id }) => !linked.has(id) && id !== home?.id)
      .slice(0, MAX_RELATED)
      .map(tieFields(ids)),
  });
}

/** What the answer to a write adds; `check` has no more rows than the server found. */
export function echoFields(
  { related, check }: { related: Tie[]; check: CheckRow[] },
  ids: ShortIds,
  maxRelated = MAX_RELATED,
): Fields {
  return dropEmpty({
    related: related.slice(0, maxRelated).map(tieFields(ids)),
    check: check.map(({ id, name, says, file, line }) => ({
      id: shortId(ids, id),
      name,
      says,
      line: `${file}:${line}`,
    })),
    check_hint: check.length > 0 ? CHECK_HINT : undefined,
  });
}

// === Lists and search ===

function valueText({ label, old, now }: ChangedValue): string {
  return `${label ? `${label} ` : ''}${old} → ${now}`;
}

/** What changed, or that the stash is new. */
export function changeFields({ kind, values, more, file, line }: ChangedStash): Fields {
  if (kind === 'new') return { new: true };
  return dropEmpty({
    changed: values.map(valueText),
    more: more || undefined,
    // Where to read on when no single value says it.
    line: file ? `${file}:${line}` : undefined,
  });
}

/** The row as text: `Keycloak · Host: node-2 · Now: 26.8.4`. */
export function rowFields(row: AnswerRow, ids: ShortIds): Fields {
  const cells = row.cells.flatMap((cell, i) => {
    if (!cell) return [];
    return i > 0 && row.head[i] ? `${row.head[i]}: ${cell}` : cell;
  });
  return dropEmpty({
    row: shorten(cells.join(' · '), MAX_ROW),
    in: row.name,
    id: shortId(ids, row.id),
    line: `${row.file}:${row.line}`,
    ended: row.ended || undefined,
    updated: day(row.updated),
  });
}

// === get_overview ===

/** The stashes an overview names by ID. */
export function overviewIds({ changed, mains }: Overview): string[] {
  return [...changed.slice(0, MAX_CHANGED), ...mains].map(({ id }) => id);
}

export function formatOverview(overview: Overview, ids: ShortIds): Fields {
  const { ready, since, total, ended, changed, changed_total, mains, loose, tags } = overview;
  const namesOf = (items: { sign: string }[], more: number) => [
    ...items.map(({ sign }) => sign),
    ...(more > 0 ? [`+${more}`] : []),
  ];
  return {
    total,
    ...dropEmpty({
      ended: ended || undefined,
      note: ready || total === 0 ? undefined : BUILDING_NOTE,
      main: mains.map((main) =>
        dropEmpty({
          id: shortId(ids, main.id),
          name: main.name,
          [main.state_by === 'agent' ? 'state' : 'about']: shorten(main.state, MAX_STATE),
          with: namesOf(main.leaves, main.more),
        }),
      ),
      alone: namesOf(
        loose.items.slice(0, MAX_LOOSE),
        loose.more + Math.max(0, loose.items.length - MAX_LOOSE),
      ),
    }),
    since: day(since),
    ...dropEmpty({
      changed_total: changed_total > MAX_CHANGED ? changed_total : undefined,
      changed: changed.slice(0, MAX_CHANGED).map((stash) => ({
        id: shortId(ids, stash.id),
        name: stash.sign,
        ...changeFields(stash),
      })),
      tags: Object.fromEntries(tags.map(({ tag, count }) => [tag, count])),
    }),
  };
}
