/**
 * The two optional files of an export ZIP that hold what agents and the map
 * know beyond the stashes themselves: `stash_links.json` and `map_places.json`.
 *
 * Both came later than the format, so a ZIP without them imports as before.
 * A row that cannot be kept is skipped and counted instead of failing the
 * import: losing one link is better than refusing a whole restore. Everything
 * is decided here, before the import touches the store.
 */
import { z } from 'zod';
import { LINK_KINDS, MAX_LINKS } from './knowledge/link-store';
import { MAX_RECORD_ID_LENGTH } from './validation';

export const LINKS_FILE = 'stash_links.json';
export const PLACES_FILE = 'map_places.json';

/**
 * Cap on the inflated size of each of the two files, far below the shared
 * limit of the archive: a link row is about 250 bytes, so this holds the full
 * 20 links of more than 10,000 stashes.
 */
export const MAX_KNOWLEDGE_FILE_SIZE = 64 * 1024 * 1024;

/** Cells of the map. */
const MAP_CELLS = 20;

const IdSchema = z.string().min(1).max(MAX_RECORD_ID_LENGTH);
const TimestampSchema = z.iso.datetime();

const LinkRowSchema = z.object({
  stash_id: IdSchema,
  target_id: IdSchema,
  kind: z.enum(LINK_KINDS),
  created_by: z.string().max(200).default(''),
  created_at: TimestampSchema,
});

const PlaceRowSchema = z.object({
  stash_id: IdSchema,
  cell: z
    .number()
    .int()
    .min(0)
    .max(MAP_CELLS - 1),
  placed_at: TimestampSchema,
});

export type ImportLinkRow = z.infer<typeof LinkRowSchema>;
export type ImportPlaceRow = z.infer<typeof PlaceRowSchema>;

/** The rows that can be stored, and how many could not. */
export interface CheckedRows<T> {
  rows: T[];
  skipped: number;
}

/**
 * Keeps the rows that match `schema` and `accept`. Looks at no more than `max`
 * rows, the most a real export can hold, so that a file full of junk does not
 * hold up the process; the rest counts as skipped.
 */
function keepRows<T>(
  rows: unknown[],
  max: number,
  schema: z.ZodType<T>,
  accept: (row: T) => boolean,
): CheckedRows<T> {
  const kept: T[] = [];
  for (const raw of rows.slice(0, max)) {
    const parsed = schema.safeParse(raw);
    if (parsed.success && accept(parsed.data)) kept.push(parsed.data);
  }
  return { rows: kept, skipped: rows.length - kept.length };
}

/**
 * The `replaces` rows that close a circle: stashes that replace each other would
 * all count as ended (`LinkStore` refuses to store such a link). Walks from stash
 * to stash and finds each row that leads back to one it is coming from.
 */
function closingCircles(rows: readonly ImportLinkRow[]): Set<ImportLinkRow> {
  const from = new Map<string, ImportLinkRow[]>();
  for (const row of rows) {
    if (row.kind !== 'replaces') continue;
    from.set(row.stash_id, [...(from.get(row.stash_id) ?? []), row]);
  }
  const closing = new Set<ImportLinkRow>();
  const done = new Set<string>();
  for (const start of from.keys()) {
    const path = [start];
    const onPath = new Set(path);
    while (path.length > 0) {
      const id = path[path.length - 1];
      const row = done.has(id) ? undefined : from.get(id)?.shift();
      if (!row) {
        done.add(id);
        onPath.delete(id);
        path.pop();
      } else if (onPath.has(row.target_id)) {
        closing.add(row);
      } else {
        onPath.add(row.target_id);
        path.push(row.target_id);
      }
    }
  }
  return closing;
}

/** Links between two different stashes of the same ZIP, one per pair and none in a circle. */
export function checkLinkRows(
  rows: unknown[],
  stashIds: ReadonlySet<unknown>,
): CheckedRows<ImportLinkRow> {
  const targets = new Map<string, Set<string>>();
  const kept = keepRows(rows, stashIds.size * MAX_LINKS, LinkRowSchema, (row) => {
    if (row.stash_id === row.target_id) return false;
    if (!stashIds.has(row.stash_id) || !stashIds.has(row.target_id)) return false;
    const seen = targets.get(row.stash_id) ?? new Set<string>();
    if (seen.has(row.target_id) || seen.size >= MAX_LINKS) return false;
    targets.set(row.stash_id, seen.add(row.target_id));
    return true;
  });
  const closing = closingCircles(kept.rows);
  return {
    rows: kept.rows.filter((row) => !closing.has(row)),
    skipped: kept.skipped + closing.size,
  };
}

/** One cell per stash and one stash per cell; the first row wins. */
export function checkPlaceRows(
  rows: unknown[],
  stashIds: ReadonlySet<unknown>,
): CheckedRows<ImportPlaceRow> {
  const placed = new Set<string>();
  const taken = new Set<number>();
  return keepRows(rows, MAP_CELLS, PlaceRowSchema, (row) => {
    if (!stashIds.has(row.stash_id) || placed.has(row.stash_id) || taken.has(row.cell)) {
      return false;
    }
    placed.add(row.stash_id);
    taken.add(row.cell);
    return true;
  });
}
