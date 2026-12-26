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

// FTS5 snippet markers — Unicode private-use characters that cannot
// appear in legitimate user content. Used internally so we can detect a
// real snippet hit without false positives from literal "**" the user
// typed (markdown bold, `**kwargs`, etc.). Replaced with the public
// "**…**" markers before snippets leave the search method.
const FTS_SNIPPET_OPEN = '';
const FTS_SNIPPET_CLOSE = '';

// Every token of a phrase opens its own index iterator, so the limit counts the
// parts FTS5 will look up, not the words the user typed: a single dotted word
// can hold hundreds of parts.
const MAX_QUERY_LENGTH = 2000;
const MAX_QUERY_TOKENS = 50;

// Runs of characters the `unicode61` tokenizer keeps together. An approximation:
// SQLite's older Unicode table also counts newer symbols (many emoji) as token
// characters. It only counts and measures the parts of a query word -- what a
// word is split into, and whether it holds a token at all, is left to FTS5.
const TOKEN_RUNS = /[\p{L}\p{N}\p{Co}]+/gu;

function formatSnippet(raw: string): string {
  // The snippet text may contain literal "**" that the user typed into their
  // content (markdown bold, `**kwargs`, …). When such literal markers sit
  // directly next to a highlighted match, naively converting the sentinels
  // produces ambiguous output like "****kwargs**" (#75). Strip the user's
  // literal "**" first so the only "**" left are the genuine highlight markers,
  // then apply the public markers. Single match-marker chars the user typed are
  // harmless and left untouched. The sentinels themselves cannot appear in user
  // content (private-use Unicode + stripped from queries), so this only ever
  // removes user-authored "**".
  return raw
    .replaceAll('**', '')
    .replaceAll(FTS_SNIPPET_OPEN, '**')
    .replaceAll(FTS_SNIPPET_CLOSE, '**');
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

export class SearchStore {
  constructor(
    private readonly db: Database.Database,
    private readonly listStashes: StashLister,
  ) {}

  // === FTS5 index sync ===
  // Called by ClawStashDB on every create / update / delete so the
  // stashes_fts virtual table stays in step with the stashes table.

  syncIndex(stashId: string): void {
    this.db.prepare('DELETE FROM stashes_fts WHERE stash_id = ?').run(stashId);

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
    this.db.prepare('DELETE FROM stashes_fts WHERE stash_id = ?').run(stashId);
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

  // === Query parsing ===

  /**
   * Turn user input into an FTS5 MATCH expression: one quoted string per word,
   * implicitly AND-combined. FTS5 splits each string with the index's own
   * tokenizer, so `ai.example.com` becomes the phrase `ai example com` and
   * matches the text as it was indexed. Inside quotes no FTS5 operator or
   * keyword is active, and FTS5 ignores a string without any token (`"..."`).
   * Returns '' for empty input or when a limit is exceeded.
   */
  buildFtsQuery(input: string): string {
    // Guard against excessively long queries
    const trimmed = input.trim();
    if (!trimmed || trimmed.length > MAX_QUERY_LENGTH) return '';

    let tokenCount = 0;
    const phrases: string[] = [];
    for (const word of trimmed.split(/\s+/)) {
      // Strip the snippet sentinels (U+E000 / U+E001) so a query cannot carry
      // them into snippet detection. `"` would end the string and NUL would
      // truncate it; the tokenizer splits at both and at every other control
      // character, so a space is equivalent.
      const text = word
        .replaceAll(FTS_SNIPPET_OPEN, '')
        .replaceAll(FTS_SNIPPET_CLOSE, '')
        // eslint-disable-next-line no-control-regex
        .replace(/["\x00-\x1F\x7F]/g, ' ');
      // NFC: a decomposed accent must not count as a split.
      const parts = text.normalize('NFC').match(TOKEN_RUNS) ?? [];
      tokenCount += Math.max(parts.length, 1);

      // Prefix matching: "pyth" matches "python". In a phrase the star applies
      // to the last part. Skip 1-char prefix scans — `a*` matches every word
      // starting with `a` and can produce a very expensive scan with huge
      // result sets on big DBs.
      const isPrefix = [...(parts.at(-1) ?? '')].length >= 2;
      phrases.push(`"${text}"${isPrefix ? '*' : ''}`);
    }

    return tokenCount > MAX_QUERY_TOKENS ? '' : phrases.join(' ');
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
    const ftsQuery = this.buildFtsQuery(query);

    if (!ftsQuery) {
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
    let countRow: { count: number };
    let rows: {
      stash_id: string;
      rank: number;
      name_snippet: string;
      desc_snippet: string;
      tags_snippet: string;
      filenames_snippet: string;
      content_snippet: string;
    }[];

    try {
      const countSql = `
        SELECT COUNT(*) as count
        FROM stashes_fts f
        JOIN stashes s ON s.id = f.stash_id
        WHERE stashes_fts MATCH ?${filterSuffix.sql}
      `;
      countRow = this.db.prepare(countSql).get(ftsQuery, ...filterSuffix.params) as {
        count: number;
      };

      // Use private-use Unicode markers (U+E000 / U+E001) so we can detect
      // a real FTS hit without confusing it with literal "**" the user wrote
      // (markdown bold, `**kwargs`, etc.). Replaced with "**" before return.
      const O = FTS_SNIPPET_OPEN;
      const C = FTS_SNIPPET_CLOSE;
      const sql = `
        SELECT f.stash_id, f.rank,
          snippet(stashes_fts, 1, '${O}', '${C}', '…', 32) as name_snippet,
          snippet(stashes_fts, 2, '${O}', '${C}', '…', 64) as desc_snippet,
          snippet(stashes_fts, 3, '${O}', '${C}', '…', 32) as tags_snippet,
          snippet(stashes_fts, 4, '${O}', '${C}', '…', 32) as filenames_snippet,
          snippet(stashes_fts, 5, '${O}', '${C}', '…', 64) as content_snippet
        FROM stashes_fts f
        JOIN stashes s ON s.id = f.stash_id
        WHERE stashes_fts MATCH ?${filterSuffix.sql}
        ORDER BY f.rank LIMIT ? OFFSET ?
      `;
      rows = this.db
        .prepare(sql)
        .all(ftsQuery, ...filterSuffix.params, limit, offset) as typeof rows;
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
      };
    }

    // Build results with full stash list info (outside try/catch so real DB errors propagate).
    // Batch-load the stash rows and their files in two IN(...) queries instead
    // of two queries per result row (former N+1 pattern). Bounded by the search
    // limit (default 20). Closes BACKLOG #45.
    const ids = rows.map((row) => row.stash_id);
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

    const stashes: SearchStashItem[] = rows.flatMap((row) => {
      const stashRow = stashRowsById.get(row.stash_id);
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

      // Only include snippets that contain highlighted matches. Detect via
      // the private-use sentinel (cannot appear in user content), then format
      // with the public "**…**" markers documented in the API contract.
      const snippets: Record<string, string> = {};
      if (row.name_snippet && row.name_snippet.includes(FTS_SNIPPET_OPEN))
        snippets.name = formatSnippet(row.name_snippet);
      if (row.desc_snippet && row.desc_snippet.includes(FTS_SNIPPET_OPEN))
        snippets.description = formatSnippet(row.desc_snippet);
      if (row.tags_snippet && row.tags_snippet.includes(FTS_SNIPPET_OPEN))
        snippets.tags = formatSnippet(row.tags_snippet);
      if (row.filenames_snippet && row.filenames_snippet.includes(FTS_SNIPPET_OPEN))
        snippets.filenames = formatSnippet(row.filenames_snippet);
      if (row.content_snippet && row.content_snippet.includes(FTS_SNIPPET_OPEN))
        snippets.file_content = formatSnippet(row.content_snippet);

      return [
        {
          ...item,
          total_size,
          files,
          relevance: Math.abs(row.rank),
          snippets: Object.keys(snippets).length > 0 ? snippets : undefined,
        },
      ];
    });

    return { stashes, total: countRow.count, query };
  }
}
