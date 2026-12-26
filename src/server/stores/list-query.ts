import type Database from 'better-sqlite3';
import type { StashFileInfo, StashListItem } from '../db-types';
import { fileSizeSql } from '../file-encoding';
import { changedAtSql } from '../knowledge/changed-at';
import { endedSql } from '../knowledge/ended';
import { isAgentReadSql } from '../knowledge/reads';
import { clampPagination, rowToStashListItem } from './_parsers';
import { tagLikePattern } from './search-store';

export const LIST_SORTS = [
  'updated',
  'changed',
  'created',
  'name',
  'sign',
  'size',
  'reads',
] as const;
export type ListSort = (typeof LIST_SORTS)[number];
export type ListDir = 'asc' | 'desc';

const DEFAULT_PAGE = 50;
/** Fewer than in the plain list: what is known about a stash is read per row. */
export const MAX_FOUND_PAGE = 200;

/** The value a stash is sorted by; `sign`, its short name, is not in the store. */
const SORT_KEYS: Record<ListSort, string> = {
  updated: 's.updated_at',
  changed: changedAtSql('s'),
  created: 's.created_at',
  name: 's.name',
  sign: `''`,
  size: `(SELECT COALESCE(SUM(${fileSizeSql('f')}), 0) FROM stash_files f WHERE f.stash_id = s.id)`,
  reads: `(SELECT COUNT(*) FROM access_log l WHERE l.stash_id = s.id AND ${isAgentReadSql('l')})`,
};

/**
 * `Übersicht` beside `Uhr`, `Note 2` before `Note 10`, whatever the case. SQLite
 * knows neither. Made at the first use: the rules of a language take 5 ms to load,
 * which the start of the server would wait for.
 */
let names: Intl.Collator | undefined;
const compareNames = (a: string, b: string) =>
  (names ??= new Intl.Collator('en', { numeric: true })).compare(a, b);

/** The last row of a page: the next one begins behind it. */
export interface ListCursor {
  sort: ListSort;
  dir: ListDir;
  key: string | number;
  id: string;
}

export interface FindStashesOptions {
  tag?: string;
  archived?: boolean;
  /** Full IDs; unknown ones are left out. */
  ids?: string[];
  ended?: boolean;
  /** Only stashes with a file changed after this date (stored form), or only the others. */
  changed?: { since: string; is: boolean };
  sort?: ListSort;
  dir?: ListDir;
  limit?: number;
  page?: number;
  /** Instead of `page`; its order wins over `sort` and `dir`. */
  after?: ListCursor;
}

export interface FoundStashes {
  stashes: StashListItem[];
  total: number;
  /** For the next page; `null` on the last one. */
  next: string | null;
}

interface Row {
  id: string;
  key: string | number;
}

/**
 * The list with every filter and order the table offers.
 *
 * IDs and sort values of all matching stashes are read and sorted here, because
 * names need a collation SQLite does not have; the rest is read for one page.
 */
export class ListQuery {
  constructor(
    private readonly db: Database.Database,
    private readonly filesOf: (ids: string[]) => Map<string, StashFileInfo[]>,
    private readonly signOf: (id: string) => string,
  ) {}

  find(options: FindStashesOptions): FoundStashes {
    const { after } = options;
    const sort = after?.sort ?? options.sort ?? 'updated';
    const dir = after?.dir ?? options.dir ?? (isText(sort) ? 'asc' : 'desc');
    const { limit, offset } = clampPagination(
      options.page,
      Math.min(options.limit ?? DEFAULT_PAGE, MAX_FOUND_PAGE),
      DEFAULT_PAGE,
    );

    const compare = comparer(sort, dir);
    const rows = this.matching(options, sort).sort(compare);
    const start = after ? rows.findIndex((row) => compare(row, after) > 0) : offset;
    const page = start < 0 ? [] : rows.slice(start, start + limit);
    const last = page.at(-1);
    const hasMore = last !== undefined && start + limit < rows.length;
    return {
      stashes: this.items(page.map(({ id }) => id)),
      total: rows.length,
      next: hasMore ? writeCursor({ sort, dir, key: last.key, id: last.id }) : null,
    };
  }

  private matching(options: FindStashesOptions, sort: ListSort): Row[] {
    const { tag, archived, ids, ended, changed } = options;
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (tag) {
      conditions.push(`s.tags LIKE ? ESCAPE '\\'`);
      params.push(tagLikePattern(tag));
    }
    if (archived !== undefined) {
      conditions.push('s.archived = ?');
      params.push(archived ? 1 : 0);
    }
    if (ids) {
      conditions.push('s.id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(ids));
    }
    if (ended !== undefined) conditions.push(`${ended ? '' : 'NOT '}${endedSql('s')}`);
    if (changed) {
      conditions.push(`${changedAtSql('s')} ${changed.is ? '>' : '<='} ?`);
      params.push(changed.since);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT s.id, ${SORT_KEYS[sort]} AS key FROM stashes s ${where}`)
      .all(...params) as Row[];
    return sort === 'sign' ? rows.map(({ id }) => ({ id, key: this.signOf(id) })) : rows;
  }

  private items(ids: string[]): StashListItem[] {
    const rows = this.db
      .prepare('SELECT * FROM stashes WHERE id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(ids)) as Record<string, unknown>[];
    const byId = new Map(rows.map((row) => [row.id as string, row]));
    const filesByStash = this.filesOf(ids);
    return ids.flatMap((id) => {
      // Gone when another process has deleted it since the query above.
      const row = byId.get(id);
      if (!row) return [];
      const files = filesByStash.get(id) ?? [];
      const total_size = files.reduce((sum, file) => sum + file.size, 0);
      return [{ ...rowToStashListItem(row), total_size, files }];
    });
  }
}

function isText(sort: ListSort): boolean {
  return sort === 'name' || sort === 'sign';
}

/** A total order: equal values go by ID, so a page never depends on chance. */
function comparer(sort: ListSort, dir: ListDir): (a: Row, b: Row) => number {
  const sign = dir === 'asc' ? 1 : -1;
  const byKey = isText(sort)
    ? (a: Row, b: Row) => compareNames(String(a.key), String(b.key))
    : (a: Row, b: Row) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return (a, b) => sign * byKey(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function writeCursor({ sort, dir, key, id }: ListCursor): string {
  return Buffer.from(JSON.stringify([sort, dir, key, id])).toString('base64url');
}

/** `null` for anything `writeCursor` did not write. */
export function readCursor(text: string): ListCursor | null {
  let parts: unknown;
  try {
    parts = JSON.parse(Buffer.from(text, 'base64url').toString());
  } catch {
    return null;
  }
  if (!Array.isArray(parts) || parts.length !== 4) return null;
  const [sort, dir, key, id] = parts as unknown[];
  const isSort = LIST_SORTS.includes(sort as ListSort);
  const isDir = dir === 'asc' || dir === 'desc';
  const isNumber = sort === 'size' || sort === 'reads';
  if (!isSort || !isDir || typeof id !== 'string') return null;
  if (typeof key !== (isNumber ? 'number' : 'string')) return null;
  return { sort: sort as ListSort, dir, key: key as string | number, id };
}
