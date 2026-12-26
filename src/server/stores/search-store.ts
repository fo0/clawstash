import type Database from 'better-sqlite3';
import type {
  SearchStashItem,
  SearchStashesResult,
  StashFileInfo,
  StashListItem,
  ListStashesOptions,
} from '../db-types';
import { safeParseTags, clampPagination, rowToStashListItem } from './_parsers';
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

interface SearchPage {
  hits: SearchHit[];
  total: number;
  match: 'all' | 'any';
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

    // Build the shared WHERE clauses (tag + archived) that are appended
    // identically to both the COUNT and the row-fetch queries. Extracting
    // them once prevents count/rows from diverging when filters are added.
    const filterSuffix = { sql: '', params: [] as unknown[] };
    if (tag) {
      filterSuffix.sql += ` AND s.tags LIKE ? ESCAPE '\\'`;
      filterSuffix.params.push(tagLikePattern(tag));
    }
    if (archived !== undefined) {
      filterSuffix.sql += ' AND s.archived = ?';
      filterSuffix.params.push(archived ? 1 : 0);
    }

    // Run FTS5 query — may throw on syntax errors despite sanitization
    let page: SearchPage;
    try {
      page = this.findHits(phrases, filterSuffix, limit, offset);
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
    const ids = page.hits.map((hit) => hit.stashId);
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

    const stashes: SearchStashItem[] = page.hits.flatMap(({ stashId, rank, snippets, places }) => {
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

    return { stashes, total: page.total, query, match: page.match };
  }

  /**
   * One page of hits: the stashes that hold every word or, when there is none,
   * those that hold any of them.
   */
  private findHits(
    phrases: QueryPhrase[],
    filter: { sql: string; params: unknown[] },
    limit: number,
    offset: number,
  ): SearchPage {
    const from = `
      FROM ${FTS_MATCHES} CROSS JOIN stashes s ON s.id = c.c0
      WHERE stashes_fts MATCH ?${filter.sql}
    `;
    // Counted in the same pass: another one takes half as long again. The texts
    // are read below, one row at a time: a sorted result would hold those of the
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

    let match: SearchPage['match'] = 'all';
    let { rows, total } = pageOf(matchAll(phrases));
    if (total === 0 && phrases.length > 1) {
      match = 'any';
      const ftsQuery = this.anyWordQuery(phrases);
      if (ftsQuery !== undefined) ({ rows, total } = pageOf(ftsQuery));
    }
    if (total === 0) return { hits: [], total, match };

    const texts = this.db.prepare(
      `SELECT ${SNIPPET_COLUMN_NAMES.join(', ')} FROM stashes_fts WHERE rowid = ?`,
    );
    const snippetFinder = new SnippetFinder(phrases);
    const placeFinder = new PlaceFinder(this.db, phrases);
    const hits = rows.map(({ rowid, stash_id, rank }): SearchHit => {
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
    return { hits, total, match };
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
