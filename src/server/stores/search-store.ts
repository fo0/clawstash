import type Database from 'better-sqlite3';
import type {
  SearchHits,
  SearchStashItem,
  SearchStashesResult,
  StashFileInfo,
  StashListItem,
  ListStashesOptions,
} from '../db-types';
import { clampPagination, MAX_PAGE_LIMIT, rowToStashListItem, safeParseTags } from './_parsers';
import { fileInfoColumnsSql, indexableContent, rowToFileInfo } from '../file-encoding';
import { FTS_MATCHES } from '../knowledge/fts';
import type { QueryPhrase } from './_fts-query';
import { PlaceFinder } from './_search-places';
import { matchAll, matchAny, parseQuery } from './_search-query';
import { SNIPPET_COLUMN_NAMES, SnippetFinder, type IndexedTexts } from './_search-snippets';

// What a match in each column of `stashes_fts` counts, in table order. The
// first one is the unindexed `stash_id`, which bm25() counts as well.
const RANK = 'bm25(0.0, 8.0, 4.0, 4.0, 2.0, 1.0)';

interface SearchHit extends Pick<SearchStashItem, 'snippets' | 'places'> {
  stashId: string;
  rank: number;
}

/** The hits asked for, the best first, and how many there are. */
interface RankedPage {
  rows: RankedRow[];
  total: number;
  match: 'all' | 'any';
}

interface SearchFilter {
  tag?: string;
  archived?: boolean;
}

/**
 * LIKE pattern (for `ESCAPE '\'`) matching one tag inside a `stashes.tags`
 * JSON array. The tag is JSON-encoded exactly as the column stores it, so a
 * tag containing `"`, `\` or a control character (all allowed by TagsSchema)
 * matches its escaped form; the LIKE wildcards `% _ \` are then escaped. For
 * every other tag this is the same `%"<tag>"%` pattern as before, still ASCII
 * case-insensitive.
 */
export function tagLikePattern(tag: string): string {
  return `%${JSON.stringify(tag).replace(/[\\%_]/g, '\\$&')}%`;
}

/**
 * FTS5 search + LIKE-fallback (refs #144).
 *
 * Extracted from ClawStashDB as the third of three store splits. Tests in
 * src/server/__tests__/db-search.test.ts pin the contract (BM25 ranking,
 * prefix matching, punctuated words, sentinel-leak protection, tag /
 * archived filters, pagination clamping).
 *
 * `searchStashes` falls back to a LIKE search via `listStashes` on
 * malformed FTS5 input. That call has to round-trip through ClawStashDB
 * because `listStashes` lives there (it touches stashes + stash_files
 * with its own pagination + filter logic). The store therefore takes a
 * `listStashes` callback in its constructor.
 */
export type StashLister = (options: ListStashesOptions) => {
  stashes: StashListItem[];
  total: number;
};

interface RankedRow {
  rowid: number;
  stash_id: string;
  rank: number;
  total: number;
}

export class SearchStore {
  constructor(
    private readonly db: Database.Database,
    private readonly listStashes: StashLister,
  ) {}

  // === FTS5 index sync ===
  // Called by ClawStashDB on every create / update / delete so the
  // stashes_fts virtual table stays in step with the stashes table.

  syncIndex(stashId: string): void {
    this.removeIndex(stashId);

    const stash = this.db
      .prepare('SELECT name, description, tags FROM stashes WHERE id = ?')
      .get(stashId) as
      | {
          name: string;
          description: string;
          tags: string;
        }
      | undefined;
    if (!stash) return;

    const files = this.db
      .prepare(
        'SELECT filename, content, encoding FROM stash_files WHERE stash_id = ? ORDER BY sort_order',
      )
      .all(stashId) as {
      filename: string;
      content: string;
      encoding: string;
    }[];

    // Filenames of every file stay searchable; base64 bytes are not text and
    // never reach the index (#802).
    const filenames = files.map((f) => f.filename).join(' ');
    const fileContent = indexableContent(files);
    const tags = safeParseTags(stash.tags).join(' ');

    this.db
      .prepare(
        `
      INSERT INTO stashes_fts (stash_id, name, description, tags, filenames, file_content)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
      )
      .run(stashId, stash.name, stash.description, tags, filenames, fileContent);
  }

  removeIndex(stashId: string): void {
    // By row number: `WHERE stash_id = ?` reads the texts of all stashes.
    this.db
      .prepare(
        'DELETE FROM stashes_fts WHERE rowid IN (SELECT id FROM stashes_fts_content WHERE c0 = ?)',
      )
      .run(stashId);
  }

  rebuildIndex(): void {
    const rebuild = this.db.transaction(() => {
      this.db.prepare('DELETE FROM stashes_fts').run();

      const stashes = this.db.prepare('SELECT id, name, description, tags FROM stashes').all() as {
        id: string;
        name: string;
        description: string;
        tags: string;
      }[];

      const insertFts = this.db.prepare(`
        INSERT INTO stashes_fts (stash_id, name, description, tags, filenames, file_content)
        VALUES (?, ?, ?, ?, ?, ?)
      `);

      // Load every file once (grouped by stash, preserving sort_order) instead
      // of one query per stash (former N+1 pattern). Closes BACKLOG #21.
      const fileRows = this.db
        .prepare(
          'SELECT stash_id, filename, content, encoding FROM stash_files ORDER BY stash_id, sort_order',
        )
        .all() as { stash_id: string; filename: string; content: string; encoding: string }[];

      const filesByStash = new Map<
        string,
        { filename: string; content: string; encoding: string }[]
      >();
      for (const { stash_id, filename, content, encoding } of fileRows) {
        let list = filesByStash.get(stash_id);
        if (!list) {
          list = [];
          filesByStash.set(stash_id, list);
        }
        list.push({ filename, content, encoding });
      }

      for (const s of stashes) {
        const files = filesByStash.get(s.id) ?? [];
        const filenames = files.map((f) => f.filename).join(' ');
        const fileContent = indexableContent(files);
        const tags = safeParseTags(s.tags).join(' ');
        insertFts.run(s.id, s.name, s.description, tags, filenames, fileContent);
      }
    });
    rebuild();
  }

  /** The words of a query as FTS5 evaluates them; see `parseQuery`. */
  buildFtsQuery(input: string): QueryPhrase[] {
    return parseQuery(input);
  }

  // === Search ===

  searchStashes(
    query: string,
    options: { tag?: string; archived?: boolean; limit?: number; page?: number } = {},
  ): SearchStashesResult {
    const { tag, archived } = options;
    // Clamp at the DB layer so MCP callers (which don't go through
    // parsePositiveInt) cannot send page=0 → negative OFFSET → SQLite
    // throw, or limit=0 → empty results despite non-zero `total`.
    const { limit, offset } = clampPagination(options.page, options.limit, 20);
    const phrases = this.buildFtsQuery(query);

    if (phrases.length === 0) {
      return { stashes: [], total: 0, query };
    }

    const found = this.unlessRefused(() => {
      const page = this.rank(phrases, options, limit, offset);
      return { ...page, hits: this.withTexts(page.rows, phrases) };
    });
    if (!found) {
      // Forward the original raw page/limit; listStashes clamps them
      // identically. Both call paths converge on the same defaults.
      const fallback = this.listStashes({
        search: query,
        tag,
        archived,
        limit: options.limit,
        page: options.page,
      });
      return {
        stashes: fallback.stashes.map((s) => ({ ...s, relevance: 0 })),
        total: fallback.total,
        query,
        // LIKE looks for the query as a whole.
        match: 'all',
      };
    }

    // Build results with full stash list info (outside try/catch so real DB errors propagate).
    // Batch-load the stash rows and their files in two IN(...) queries instead
    // of two queries per result row (former N+1 pattern). Bounded by the search
    // limit (default 20). Closes BACKLOG #45.
    const ids = found.hits.map((hit) => hit.stashId);
    const placeholders = ids.map(() => '?').join(', ');

    const stashRowsById = new Map<string, Record<string, unknown>>();
    const filesByStash = new Map<string, StashFileInfo[]>();
    if (ids.length > 0) {
      const stashRows = this.db
        .prepare(`SELECT * FROM stashes WHERE id IN (${placeholders})`)
        .all(...ids) as Record<string, unknown>[];
      for (const stashRow of stashRows) {
        stashRowsById.set(stashRow.id as string, stashRow);
      }

      const fileRows = this.db
        .prepare(
          `SELECT stash_id, ${fileInfoColumnsSql()} FROM stash_files WHERE stash_id IN (${placeholders}) ORDER BY stash_id, sort_order`,
        )
        .all(...ids) as Record<string, unknown>[];
      for (const row of fileRows) {
        const stashId = row.stash_id as string;
        let list = filesByStash.get(stashId);
        if (!list) {
          list = [];
          filesByStash.set(stashId, list);
        }
        list.push(rowToFileInfo(row));
      }
    }

    const stashes: SearchStashItem[] = found.hits.flatMap(({ stashId, rank, snippets, places }) => {
      const stashRow = stashRowsById.get(stashId);
      // The FTS hit and the batched `stashes` fetch are two separate
      // statements. A stash deleted between them (the stdio MCP server runs in
      // its own process against the same file) leaves a hit with no row, and
      // the previous unchecked `as Record<string, unknown>` cast hid that from
      // the compiler: `rowToStashListItem(undefined)` then threw a TypeError
      // and turned the whole search into a 500. Drop the stale hit instead —
      // `total` still reports the count the JOINed COUNT(*) saw.
      if (!stashRow) return [];
      const item = rowToStashListItem(stashRow);
      const files = filesByStash.get(item.id) ?? [];
      const total_size = files.reduce((sum, f) => sum + f.size, 0);

      return [
        {
          ...item,
          total_size,
          files,
          relevance: Math.abs(rank),
          snippets,
          places,
        },
      ];
    });

    return { stashes, total: found.total, query, match: found.match };
  }

  /**
   * Every hit of `searchStashes`, in its order, each with how well it matches: 1
   * for the best one. No text is read, so it may be asked for all of a large store.
   */
  searchHits(query: string, filter: SearchFilter = {}): SearchHits {
    const phrases = this.buildFtsQuery(query);
    if (phrases.length === 0) return { hits: new Map() };
    const found = this.unlessRefused(() => this.rank(phrases, filter, -1, 0));
    if (!found) return { hits: this.listAll(query, filter), match: 'all' };
    // Ranks are negative, the best one is furthest from zero.
    const best = found.rows[0]?.rank;
    const hits = new Map(found.rows.map((row) => [row.stash_id, best < 0 ? row.rank / best : 1]));
    return { hits, match: found.match };
  }

  /** What `searchStashes` lists when FTS5 refuses the query: LIKE knows no ranks. */
  private listAll(search: string, filter: SearchFilter): Map<string, number> {
    const hits = new Map<string, number>();
    for (let page = 1; ; page++) {
      const { stashes } = this.listStashes({ search, ...filter, page, limit: MAX_PAGE_LIMIT });
      for (const { id } of stashes) hits.set(id, 1);
      if (stashes.length < MAX_PAGE_LIMIT) return hits;
    }
  }

  /** Null when FTS5 takes the query for a syntax error, whatever `parseQuery` did to it. */
  private unlessRefused<T>(search: () => T): T | null {
    try {
      return search();
    } catch (err) {
      // Only fall back to LIKE search for FTS5-specific errors (syntax /
      // malformed MATCH). Other errors (Zod, schema, I/O, etc.) must
      // propagate so real bugs are not silently swallowed.
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      const isFtsSyntaxError =
        msg.includes('fts5') || msg.includes('syntax') || msg.includes('malformed');
      if (!isFtsSyntaxError) throw err;
      console.warn(
        '[DB] FTS5 search failed, falling back to LIKE:',
        err instanceof Error ? err.message : err,
      );
      return null;
    }
  }

  /**
   * The stashes that hold every word or, when there is none, those that hold any
   * of them. A `limit` of -1 is none.
   */
  private rank(
    phrases: QueryPhrase[],
    { tag, archived }: SearchFilter,
    limit: number,
    offset: number,
  ): RankedPage {
    // Once for the count and the rows, so that they cannot diverge.
    const filter = { sql: '', params: [] as unknown[] };
    if (tag) {
      filter.sql += ` AND s.tags LIKE ? ESCAPE '\\'`;
      filter.params.push(tagLikePattern(tag));
    }
    if (archived !== undefined) {
      filter.sql += ' AND s.archived = ?';
      filter.params.push(archived ? 1 : 0);
    }
    const from = `
      FROM ${FTS_MATCHES} CROSS JOIN stashes s ON s.id = c.c0
      WHERE stashes_fts MATCH ?${filter.sql}
    `;
    // Counted in the same pass: another one takes half as long again. The texts
    // are read in `withTexts`, one row at a time: a sorted result would hold those of the
    // whole page in memory.
    const ranked = this.db.prepare(
      `SELECT f.rowid, c.c0 AS stash_id, f.rank, COUNT(*) OVER () AS total
       ${from} AND f.rank MATCH '${RANK}'
       ORDER BY f.rank, s.updated_at DESC, f.rowid DESC LIMIT ? OFFSET ?`,
    );
    const count = this.db.prepare(`SELECT COUNT(*) ${from}`).pluck();
    const pageOf = (ftsQuery: string) => {
      const rows = ranked.all(ftsQuery, ...filter.params, limit, offset) as RankedRow[];
      // A page behind the last one has no row to say it.
      const total = rows[0]?.total ?? (count.get(ftsQuery, ...filter.params) as number);
      return { rows, total };
    };

    let match: RankedPage['match'] = 'all';
    let { rows, total } = pageOf(matchAll(phrases));
    if (total === 0 && phrases.length > 1) {
      match = 'any';
      const ftsQuery = this.anyWordQuery(phrases);
      if (ftsQuery !== undefined) ({ rows, total } = pageOf(ftsQuery));
    }
    return { rows, total, match };
  }

  private withTexts(rows: readonly RankedRow[], phrases: QueryPhrase[]): SearchHit[] {
    if (rows.length === 0) return [];
    const texts = this.db.prepare(
      `SELECT ${SNIPPET_COLUMN_NAMES.join(', ')} FROM stashes_fts WHERE rowid = ?`,
    );
    const snippetFinder = new SnippetFinder(phrases);
    const placeFinder = new PlaceFinder(this.db, phrases);
    return rows.map(({ rowid, stash_id, rank }): SearchHit => {
      // Gone when another process has changed the stash since the query above.
      const row = texts.get(rowid) as IndexedTexts | undefined;
      const snippets = row && snippetFinder.find(row);
      return {
        stashId: stash_id,
        rank,
        snippets,
        places: snippets?.file_content ? placeFinder.find(stash_id) : undefined,
      };
    });
  }

  private anyWordQuery(phrases: QueryPhrase[]): string | undefined {
    const stashes = this.db.prepare('SELECT COUNT(*) AS count FROM stashes');
    const holding = this.db.prepare(
      'SELECT COUNT(*) AS count FROM stashes_fts WHERE stashes_fts MATCH ?',
    );
    return matchAny(
      phrases,
      (match) => (holding.get(match) as { count: number }).count,
      (stashes.get() as { count: number }).count,
    );
  }
}
