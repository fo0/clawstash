import Database from 'better-sqlite3';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import {
  canonicalBase64,
  fileInfoColumnsSql,
  fileSizeSql,
  isSameFile,
  normalizeFileInput,
  rowToFileInfo,
  toFileEncoding,
} from './file-encoding';
import { assertDatabaseWritable } from './db-access-check';
import { INITIAL_SCHEMA_SQL } from './db-schema';
import { applyPendingMigrations } from './db-migrations';
import { TokenStore } from './stores/token-store';
import { SessionStore } from './stores/session-store';
import { VersionStore } from './stores/version-store';
import { SearchStore, tagLikePattern } from './stores/search-store';
import { BackupStore } from './stores/backup-store';
import { ListQuery, type FindStashesOptions, type FoundStashes } from './stores/list-query';
import { readStoreHints, type StoreHints } from './stores/store-hints';
import { Knowledge } from './knowledge';
import { agentState, carryState, holdsOwnState, keptMark, withState } from './knowledge/state';
import {
  safeParseTags,
  safeParseMetadata,
  clampPagination,
  rowToStashFile,
  rowToStashListItem,
} from './stores/_parsers';
import type {
  BackupCandidate,
  BackupLogEntry,
  BackupStashState,
  StashMutationEvent,
  StashMutationListener,
  Stash,
  StashFile,
  FileEncoding,
  StashVersion,
  StashVersionListItem,
  StashFileInfo,
  StashListItem,
  StashMeta,
  AccessLogEntry,
  DeletionAuditEntry,
  TokenScope,
  ApiTokenListItem,
  CreateStashInput,
  StashNotesInput,
  UpdateStashInput,
  ListStashesOptions,
  SearchStashesResult,
  TagGraphOptions,
  TagGraphResult,
  StashGraphOptions,
  StashGraphNode,
  StashGraphEdge,
  StashGraphResult,
} from './db-types';

// Re-export the data model so existing importers (`import { Stash } from
// './db'`) keep working unchanged. The actual declarations now live in
// db-types.ts. See refactor PR for #129.
export type {
  BackupCandidate,
  BackupLogEntry,
  BackupStashState,
  BackupSyncState,
  BackupTrigger,
  StashMutationAction,
  StashMutationEvent,
  StashMutationListener,
  Stash,
  StashFile,
  StashFileInput,
  FileEncoding,
  StashVersionFile,
  StashVersion,
  StashVersionListItem,
  StashFileInfo,
  StashListItem,
  StashMeta,
  AccessLogEntry,
  DeletionAuditEntry,
  TokenScope,
  ApiToken,
  ApiTokenListItem,
  CreatedApiToken,
  CreateStashInput,
  StashNotesInput,
  UpdateStashInput,
  ListStashesOptions,
  SearchStashItem,
  SearchStashesResult,
  TagGraphOptions,
  TagGraphResult,
  StashGraphOptions,
  StashGraphNode,
  StashGraphEdge,
  StashGraphResult,
} from './db-types';

// Version-history retention (refs #535) lives with the version SQL in
// VersionStore; re-exported here so `MAX_ACCESS_LOG_ROWS` and the version cap
// are discoverable from the same module.
export { DEFAULT_STASH_VERSION_LIMIT, resolveStashVersionLimit } from './stores/version-store';

/** Stash-graph rows fetched when the caller does not pass a `limit`. */
const DEFAULT_GRAPH_STASHES = 200;
/**
 * Hard upper bound on stash-graph rows. `getStashGraph` builds edges with
 * nested loops over the fetched rows, so this cap is what keeps the endpoint's
 * cost bounded regardless of the requested `limit`.
 */
const MAX_GRAPH_STASHES = 1000;

/**
 * Retention cap for `access_log`, mirroring `backup_log`'s `MAX_LOG_ROWS`.
 *
 * The access log is a *usage* trail — one row per read/create/update across
 * REST, MCP and the UI — so it grows far faster than the backup log and needs
 * a much larger cap: 20k rows are roughly 3 MB and still cover a long tail of
 * history for the per-stash view (100 rows) and the API (max 1000 rows).
 */
export const MAX_ACCESS_LOG_ROWS = 20_000;
/**
 * Inserts between prune passes. Unlike `backup_log` (a handful of rows every
 * few minutes) `access_log` is written on every request, so pruning on each
 * insert would put a scan of the whole table on the hot read path. Amortising
 * it over this many inserts keeps the table bounded by
 * `MAX_ACCESS_LOG_ROWS + ACCESS_LOG_PRUNE_INTERVAL` at a negligible cost.
 */
export const ACCESS_LOG_PRUNE_INTERVAL = 500;

/**
 * Attachment / encoding / content of an imported file row (#802). Coerced
 * strictly like `archived`: only `true` / `1` mean attachment, only
 * `'base64'` means base64 — which forces attachment and is stored canonical.
 * Rows from older exports lack both columns and import as text files.
 */
function importedFileFields(row: Record<string, unknown>): {
  content: unknown;
  attachment: 0 | 1;
  encoding: FileEncoding;
} {
  const encoding = toFileEncoding(row.encoding);
  if (encoding === 'base64') {
    const content = typeof row.content === 'string' ? row.content : '';
    return { content: canonicalBase64(content), attachment: 1, encoding };
  }
  const attachment = row.attachment === true || row.attachment === 1 ? 1 : 0;
  return { content: row.content, attachment, encoding };
}

/** Characters of a stash ID that lists show and that are enough to name a stash. */
export const SHORT_ID_LENGTH = 8;
const UUID_LENGTH = 36;
/** A UUID as `crypto.randomUUID()` writes it, or its start. Lets no wildcard or quote through. */
const UUID_PREFIX_PATTERN = new RegExp(`^[0-9a-f]{${SHORT_ID_LENGTH}}[0-9a-f-]*$`);

/** A short stash ID that fits more than one stash. The message is written for the caller. */
export class AmbiguousStashIdError extends Error {
  constructor(prefix: string) {
    super(`Stash ID "${prefix}" is ambiguous: several stashes start with it. Use more characters.`);
    this.name = 'AmbiguousStashIdError';
  }
}

/**
 * By name, not `instanceof`: the database is a singleton on `globalThis`, so in
 * a Next.js build it can come from another route's bundle, with its own copy of
 * the class.
 */
export function isAmbiguousStashIdError(err: unknown): err is AmbiguousStashIdError {
  return err instanceof Error && err.name === 'AmbiguousStashIdError';
}

function sharedPrefixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n;
}

/** True when another process held a lock longer than SQLite waited for it. */
function isBusy(err: unknown): boolean {
  return err instanceof Error && 'code' in err && String(err.code).startsWith('SQLITE_BUSY');
}

/** How long `switchToWal` tries, as long as better-sqlite3 waits for any other lock. */
const WAL_TIMEOUT_MS = 5000;

/**
 * Two processes that open a new store at once both want to switch it to WAL.
 * SQLite does not wait for the lock that takes, so this does.
 */
function switchToWal(db: Database.Database): void {
  const giveUpAt = Date.now() + WAL_TIMEOUT_MS;
  for (;;) {
    try {
      db.pragma('journal_mode = WAL');
      return;
    } catch (err) {
      if (!isBusy(err) || Date.now() > giveUpAt) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

/** True when the input holds a field that makes a new version. */
function hasContent(input: UpdateStashInput): boolean {
  return (
    input.name !== undefined ||
    input.description !== undefined ||
    input.tags !== undefined ||
    input.metadata !== undefined ||
    input.files !== undefined
  );
}

export class ClawStashDB {
  /** Links, ties, facts, changes and the map (#860). */
  readonly knowledge: Knowledge;
  private db: Database.Database;
  private tokens: TokenStore;
  private sessions: SessionStore;
  private versions: VersionStore;
  private search: SearchStore;
  private list: ListQuery;
  private backup: BackupStore;
  // Fired after successful mutation transactions (create/update/delete/
  // archive/import). Used by the backup scheduler to debounce repo syncs.
  // Process-local: the stdio MCP server runs without a listener and is
  // caught up by the web process's next scheduled sync.
  private mutationListener: StashMutationListener | null = null;
  // Inserts since the last access_log prune (see ACCESS_LOG_PRUNE_INTERVAL).
  // Process-local and deliberately not persisted: a restart only delays the
  // next prune, it never lets the table grow past one interval per process.
  private accessLogWrites = 0;

  constructor(dbPath?: string) {
    const resolvedPath = dbPath || process.env.DATABASE_PATH || './data/clawstash.db';
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (resolvedPath !== ':memory:') {
      // SQLite silently falls back to read-only on write-protected files;
      // fail fast with an actionable error instead (Docker bind mounts).
      assertDatabaseWritable(dir, resolvedPath);
    }
    this.db = new Database(resolvedPath);
    switchToWal(this.db);
    this.db.pragma('foreign_keys = ON');
    this.init();
    this.tokens = new TokenStore(this.db);
    this.sessions = new SessionStore(this.db);
    // VersionStore takes a stash-updater callback for restoreStashVersion
    // (which has to round-trip through updateStash to keep stash_files +
    // FTS sync atomic). Wired here so the store stays DB-only.
    this.versions = new VersionStore(this.db, (id, input, createdBy, stateWritten) =>
      this.writeVersion(id, input, createdBy, { stateWritten }),
    );
    // SearchStore takes a listStashes callback for the LIKE-fallback path
    // on malformed FTS5 input. listStashes still lives on ClawStashDB —
    // it touches stashes + stash_files with its own pagination / filter
    // SQL that we don't duplicate.
    this.search = new SearchStore(this.db, (options) => this.listStashes(options));
    this.list = new ListQuery(
      this.db,
      (ids) => this.getFileInfoByStash(ids),
      (id) => this.knowledge.names.get(id),
    );
    this.backup = new BackupStore(this.db);
    this.knowledge = new Knowledge(this.db, this);
  }

  setMutationListener(listener: StashMutationListener | null): void {
    this.mutationListener = listener;
  }

  private fireMutation(event: StashMutationEvent): void {
    if (!this.mutationListener) return;
    try {
      this.mutationListener(event);
    } catch (err) {
      // A broken listener must never fail the mutation itself.
      console.error('[clawstash] mutation listener failed:', err);
    }
  }

  private init() {
    this.db.exec(INITIAL_SCHEMA_SQL);
    applyPendingMigrations(this.db);
  }

  private rowToStash(row: Record<string, unknown>): Omit<Stash, 'files'> {
    return {
      id: row.id as string,
      name: (row.name as string) || '',
      description: (row.description as string) || '',
      tags: safeParseTags(row.tags),
      metadata: safeParseMetadata(row.metadata),
      version: (row.version as number) || 1,
      archived: (row.archived as number) === 1,
      backup_enabled: (row.backup_enabled as number) === 1,
      created_at: row.created_at as string,
      updated_at: row.updated_at as string,
    };
  }

  /** State and links of a stash, each only when there is one. */
  private notesOf(id: string, metadata: Stash['metadata']): Pick<Stash, 'state' | 'links'> {
    const state = agentState(metadata);
    const links = this.knowledge.links.of(id);
    return { ...(state && { state }), ...(links.length > 0 && { links }) };
  }

  /**
   * Batch-load file metadata for the given stash IDs in a single query, grouped
   * by stash_id (preserving sort_order). Replaces per-row N+1 lookups in list
   * paths. Returns an empty map for an empty input.
   */
  private getFileInfoByStash(stashIds: string[]): Map<string, StashFileInfo[]> {
    const byStash = new Map<string, StashFileInfo[]>();
    if (stashIds.length === 0) return byStash;

    const placeholders = stashIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT stash_id, ${fileInfoColumnsSql()} FROM stash_files WHERE stash_id IN (${placeholders}) ORDER BY stash_id, sort_order`,
      )
      .all(...stashIds) as Record<string, unknown>[];

    for (const row of rows) {
      const stashId = row.stash_id as string;
      let list = byStash.get(stashId);
      if (!list) {
        list = [];
        byStash.set(stashId, list);
      }
      list.push(rowToFileInfo(row));
    }
    return byStash;
  }

  /**
   * Prepared `stash_files` insert taking a full file row. Shared by create
   * and update so the column list (incl. attachment / encoding / updated_at,
   * #802) exists once.
   */
  private prepareInsertFile(): (file: StashFile) => void {
    const stmt = this.db.prepare(`
      INSERT INTO stash_files (id, stash_id, filename, content, language, sort_order, attachment, encoding, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    return (file) => {
      stmt.run(
        file.id,
        file.stash_id,
        file.filename,
        file.content,
        file.language,
        file.sort_order,
        file.attachment ? 1 : 0,
        file.encoding,
        file.updated_at,
      );
    };
  }

  logAccess(
    stashId: string,
    source: 'api' | 'mcp' | 'ui',
    action: string,
    ip?: string,
    userAgent?: string,
    /** Label of the API token that calls. */
    client?: string,
  ): void {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    try {
      this.db
        .prepare(
          `
      INSERT INTO access_log (id, stash_id, source, action, timestamp, ip, user_agent, client)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
        )
        .run(id, stashId, source, action, now, ip || null, userAgent || null, client || null);

      if (++this.accessLogWrites >= ACCESS_LOG_PRUNE_INTERVAL) {
        this.accessLogWrites = 0;
        this.pruneAccessLog();
      }
    } catch (err) {
      // Another process has held the write lock longer than SQLite waits. The
      // caller has its answer already, a row less in the log must not cost it.
      if (!isBusy(err)) throw err;
      console.error(`[DB] The database is locked, an access to stash ${stashId} is not logged`);
    }
  }

  /**
   * Drop the oldest `access_log` rows beyond `MAX_ACCESS_LOG_ROWS`. Same
   * shape as `BackupStore.insertBackupLogEntries` (`timestamp` + `id` as
   * tiebreaker so same-timestamp rows prune deterministically), just
   * amortised instead of running on every insert.
   */
  private pruneAccessLog(): void {
    this.db
      .prepare(
        `
      DELETE FROM access_log WHERE id NOT IN (
        SELECT id FROM access_log ORDER BY timestamp DESC, id DESC LIMIT ?
      )
    `,
      )
      .run(MAX_ACCESS_LOG_ROWS);
  }

  getAccessLog(stashId: string, limit = 100): AccessLogEntry[] {
    return this.db
      .prepare('SELECT * FROM access_log WHERE stash_id = ? ORDER BY timestamp DESC LIMIT ?')
      .all(stashId, limit) as AccessLogEntry[];
  }

  /**
   * Durable deletion trail. Rows in `deletion_audit` have no FK to stashes, so
   * they survive the deleted stash (unlike `access_log`, which CASCADEs away).
   * Most-recent first. Closes BACKLOG #42.
   */
  getDeletionAudit(limit = 100): DeletionAuditEntry[] {
    return this.db
      .prepare('SELECT * FROM deletion_audit ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as DeletionAuditEntry[];
  }

  /** `createdBy` is the author of the links; version 1 is always by `system`. */
  createStash(input: CreateStashInput, createdBy = 'system'): Stash {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    // Normalize before the transaction: base64 is canonicalized (and throws on
    // invalid input a caller bypassing Zod might send) and forces attachment.
    const inputFiles = input.files.map(normalizeFileInput);
    const metadata = withState(input.metadata ?? {}, input.state);

    const insertStash = this.db.prepare(`
      INSERT INTO stashes (id, name, description, tags, metadata, version, created_at, updated_at, state_written)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertFile = this.prepareInsertFile();

    const transaction = this.db.transaction(() => {
      const name = input.name || '';
      const description = input.description || '';
      const tagsJson = JSON.stringify(input.tags || []);
      const metadataJson = JSON.stringify(metadata);

      const stateWritten = input.state?.trim() || null;
      insertStash.run(id, name, description, tagsJson, metadataJson, 1, now, now, stateWritten);

      const files: StashFile[] = [];
      for (let i = 0; i < inputFiles.length; i++) {
        const file: StashFile = {
          ...inputFiles[i],
          id: crypto.randomUUID(),
          stash_id: id,
          sort_order: i,
          updated_at: now,
        };
        insertFile(file);
        files.push(file);
      }

      // Store initial version (v1) so it can be compared with future updates.
      // Delegated to VersionStore (refs #144) — same INSERT statements,
      // moved next to the version read paths.
      this.versions.insertVersionSnapshot({
        stashId: id,
        name,
        description,
        tagsJson,
        metadataJson,
        stateWritten,
        version: 1,
        createdBy: 'system',
        createdAt: now,
        startedAt: now,
        changeSummaryJson: '{}',
        files,
      });

      // Keep stash relations + FTS index inside the same transaction as the
      // stash/file/version inserts. If any post-insert step fails, everything
      // rolls back together and we never end up with a stash that has stale
      // relations or a missing FTS row.
      this.updateStashRelations(id, input.tags || []);
      this.syncFtsIndex(id);
      if (input.links) this.knowledge.links.set(id, input.links, createdBy);

      return files;
    });

    const files = transaction();

    const stash: Stash = {
      id,
      name: input.name || '',
      description: input.description || '',
      tags: input.tags || [],
      metadata,
      version: 1,
      archived: false,
      backup_enabled: true,
      created_at: now,
      updated_at: now,
      ...this.notesOf(id, metadata),
      files,
    };
    this.knowledge.wrote(id, stash);
    this.fireMutation({ action: 'create', stashId: id, name: stash.name });
    return stash;
  }

  /**
   * The full stash ID behind an ID or the start of one; `null` when there is
   * no such stash. Throws `AmbiguousStashIdError` when a prefix fits several.
   *
   * Callers at the edge (REST route, MCP tool) resolve once per request, so
   * everything below them works with full IDs only.
   *
   * Prefixes work for UUIDs, the only IDs ClawStash issues. An import can bring
   * other ones ("note-1" beside "note-10"); those are taken whole, or a second
   * delete of "note-1" would hit its neighbour.
   */
  resolveStashId(idOrPrefix: string): string | null {
    if (this.stashExists(idOrPrefix)) return idOrPrefix;
    if (!UUID_PREFIX_PATTERN.test(idOrPrefix)) return null;
    // A range on the primary key, not LIKE: every ID that starts with the
    // prefix sorts directly behind it. Two rows are enough to know it is not
    // unique.
    const rows = this.db
      .prepare(
        `SELECT id FROM stashes
         WHERE id > @prefix AND id < @end AND length(id) = @length
         ORDER BY id LIMIT 2`,
      )
      .all({ prefix: idOrPrefix, end: `${idOrPrefix}\u{10FFFF}`, length: UUID_LENGTH }) as {
      id: string;
    }[];
    if (rows.length > 1) throw new AmbiguousStashIdError(idOrPrefix);
    return rows[0]?.id ?? null;
  }

  /**
   * The form of each ID that lists show: its first `SHORT_ID_LENGTH`
   * characters, more where another stash of the store starts with the same
   * ones. `resolveStashId` takes every one of them back to its stash.
   */
  shortStashIds(ids: string[]): Map<string, string> {
    // In sorted order the closest relatives of an ID are its two neighbours.
    const before = this.db
      .prepare('SELECT id FROM stashes WHERE id < ? ORDER BY id DESC LIMIT 1')
      .pluck();
    const after = this.db
      .prepare('SELECT id FROM stashes WHERE id > ? ORDER BY id LIMIT 1')
      .pluck();
    return new Map(
      ids.map((id) => {
        if (id.length !== UUID_LENGTH || !UUID_PREFIX_PATTERN.test(id)) return [id, id];
        const shared = [before.get(id), after.get(id)].map((other) =>
          sharedPrefixLength(id, (other as string | undefined) ?? ''),
        );
        return [id, id.slice(0, Math.max(SHORT_ID_LENGTH, ...shared.map((n) => n + 1)))];
      }),
    );
  }

  stashExists(id: string): boolean {
    const row = this.db.prepare('SELECT 1 FROM stashes WHERE id = ?').get(id);
    return !!row;
  }

  getStash(id: string): Stash | null {
    const row = this.db.prepare('SELECT * FROM stashes WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    if (!row) return null;

    const files = (
      this.db
        .prepare('SELECT * FROM stash_files WHERE stash_id = ? ORDER BY sort_order')
        .all(id) as Record<string, unknown>[]
    ).map(rowToStashFile);

    const stash = this.rowToStash(row);
    return { ...stash, ...this.notesOf(id, stash.metadata), files };
  }

  getStashMeta(id: string): StashMeta | null {
    const row = this.db.prepare('SELECT * FROM stashes WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    if (!row) return null;

    const files = (
      this.db
        .prepare(
          `SELECT ${fileInfoColumnsSql()} FROM stash_files WHERE stash_id = ? ORDER BY sort_order`,
        )
        .all(id) as Record<string, unknown>[]
    ).map(rowToFileInfo);

    const total_size = files.reduce((sum, f) => sum + f.size, 0);
    const stash = this.rowToStash(row);
    return { ...stash, total_size, ...this.notesOf(id, stash.metadata), files };
  }

  getStashFile(stashId: string, filename: string): StashFile | null {
    const row = this.db
      .prepare('SELECT * FROM stash_files WHERE stash_id = ? AND filename = ?')
      .get(stashId, filename) as Record<string, unknown> | undefined;
    return row ? rowToStashFile(row) : null;
  }

  listStashes(options: ListStashesOptions = {}): { stashes: StashListItem[]; total: number } {
    const { search, tag, archived } = options;
    // Clamp at the DB layer so callers that bypass parsePositiveInt (MCP,
    // direct DB) cannot send `page=0`/negative/non-int and produce a
    // SQLite "OFFSET should be non-negative" error or a `LIMIT 0` page.
    const { limit, offset } = clampPagination(options.page, options.limit, 50);
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (search) {
      conditions.push(`(g.name LIKE ? ESCAPE '\\' OR g.description LIKE ? ESCAPE '\\' OR EXISTS (
        SELECT 1 FROM stash_files gf WHERE gf.stash_id = g.id AND ((gf.encoding != 'base64' AND gf.content LIKE ? ESCAPE '\\') OR gf.filename LIKE ? ESCAPE '\\')
      ))`);
      const escaped = search.replace(/[\\%_]/g, '\\$&');
      const term = `%${escaped}%`;
      params.push(term, term, term, term);
    }

    if (tag) {
      conditions.push(`g.tags LIKE ? ESCAPE '\\'`);
      params.push(tagLikePattern(tag));
    }

    if (archived !== undefined) {
      conditions.push('g.archived = ?');
      params.push(archived ? 1 : 0);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = this.db
      .prepare(`SELECT COUNT(*) as count FROM stashes g ${where}`)
      .get(...params) as { count: number };

    const rows = this.db
      .prepare(`SELECT g.* FROM stashes g ${where} ORDER BY g.updated_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Record<string, unknown>[];

    const items = rows.map((row) => rowToStashListItem(row));

    // Batch-load files for all listed stashes in a single query instead of one
    // query per row (former N+1 pattern). Bounded by the page limit. Closes
    // BACKLOG #46.
    const filesByStash = this.getFileInfoByStash(items.map((item) => item.id));

    const stashes: StashListItem[] = items.map((item) => {
      const files = filesByStash.get(item.id) ?? [];
      const total_size = files.reduce((sum, f) => sum + f.size, 0);
      return { ...item, total_size, files };
    });

    return { stashes, total: countRow.count };
  }

  /** The list with more filters, orders and stable paging; `listStashes` stays as it was. */
  findStashes(options: FindStashesOptions): FoundStashes {
    return this.list.find(options);
  }

  // === FTS5 Full-Text Search ===
  // Delegated to SearchStore (src/server/stores/search-store.ts).

  private syncFtsIndex(stashId: string): void {
    this.search.syncIndex(stashId);
  }

  private removeFtsIndex(stashId: string): void {
    this.search.removeIndex(stashId);
  }

  rebuildFtsIndex(): void {
    this.search.rebuildIndex();
  }

  searchStashes(
    query: string,
    options: { tag?: string; archived?: boolean; limit?: number; page?: number } = {},
  ): SearchStashesResult {
    return this.search.searchStashes(query, options);
  }

  updateStash(id: string, input: UpdateStashInput, createdBy = 'system'): Stash | null {
    // State, links and flags alone make no new version, nor does an empty input.
    if (!hasContent(input)) return this.setStashNotes(id, input, createdBy)?.stash ?? null;
    return this.writeVersion(id, input, createdBy);
  }

  private stateWritten(id: string): string | null {
    return this.db.prepare('SELECT state_written FROM stashes WHERE id = ?').pluck().get(id) as
      string | null;
  }

  /** `restored` marks a restore: it takes the metadata exactly, also what they lack. */
  private writeVersion(
    id: string,
    input: UpdateStashInput,
    createdBy: string,
    restored?: { stateWritten: string | null },
  ): Stash | null {
    // Normalize before the transaction (see createStash).
    const inputFiles = input.files?.map(normalizeFileInput);

    const transaction = this.db.transaction((): boolean => {
      // Read under the write lock: what another process stored while this one
      // waited for it belongs into the history as well.
      const existing = this.getStash(id);
      if (!existing) return false;

      const now = new Date().toISOString();
      const newVersion = existing.version + 1;
      const stateWritten = keptMark(existing.metadata, this.stateWritten(id));
      // Undefined when neither `metadata` nor a changed `state` came in.
      const given =
        input.metadata && input.state === undefined && !restored
          ? carryState(input.metadata, existing.metadata, stateWritten)
          : input.metadata;
      const kept = withState(given ?? existing.metadata, input.state);
      const metadata = kept === existing.metadata ? undefined : kept;
      const written = restored
        ? restored.stateWritten
        : input.state === undefined
          ? stateWritten
          : input.state.trim() || null;

      // Compute change summary
      const changeSummary: Record<string, unknown> = {};
      if (input.name !== undefined && input.name !== existing.name) changeSummary.name = true;
      if (input.description !== undefined && input.description !== existing.description)
        changeSummary.description = true;
      if (input.tags !== undefined) {
        const oldTags = new Set(existing.tags);
        const newTags = new Set(input.tags);
        const added = input.tags.filter((t) => !oldTags.has(t));
        const removed = existing.tags.filter((t) => !newTags.has(t));
        if (added.length || removed.length) {
          changeSummary.tags = true;
          changeSummary.tags_added = added;
          changeSummary.tags_removed = removed;
        }
      }
      if (input.files !== undefined) changeSummary.files = true;
      if (metadata !== undefined) changeSummary.metadata = true;

      // Snapshot current state into stash_versions before applying changes
      // Skip if this version was already recorded (e.g. v1 stored during creation)
      const existingVersionRecord = this.db
        .prepare('SELECT id FROM stash_versions WHERE stash_id = ? AND version = ?')
        .get(id, existing.version) as { id: string } | undefined;

      if (!existingVersionRecord) {
        // Snapshot via VersionStore (refs #144). Identical INSERT semantics,
        // moved next to the read paths.
        this.versions.insertVersionSnapshot({
          stashId: id,
          name: existing.name,
          description: existing.description,
          tagsJson: JSON.stringify(existing.tags),
          metadataJson: JSON.stringify(existing.metadata),
          stateWritten,
          version: existing.version,
          createdBy,
          createdAt: now,
          startedAt: existing.updated_at,
          changeSummaryJson: JSON.stringify(changeSummary),
          files: existing.files,
        });
      }

      // Apply the update
      const updates: string[] = ['updated_at = ?', 'version = ?', 'state_written = ?'];
      const params: unknown[] = [now, newVersion, keptMark(kept, written)];

      if (input.name !== undefined) {
        updates.push('name = ?');
        params.push(input.name);
      }
      if (input.description !== undefined) {
        updates.push('description = ?');
        params.push(input.description);
      }
      if (input.tags !== undefined) {
        updates.push('tags = ?');
        params.push(JSON.stringify(input.tags));
      }
      if (metadata !== undefined) {
        updates.push('metadata = ?');
        params.push(JSON.stringify(metadata));
      }
      // Allow `archived` to be flipped inside the same transaction so the
      // route handler can apply archive + content changes atomically (a
      // thrown content update cannot half-flip the archive flag).
      if (input.archived !== undefined) {
        updates.push('archived = ?');
        params.push(input.archived ? 1 : 0);
      }
      if (input.backup_enabled !== undefined) {
        updates.push('backup_enabled = ?');
        params.push(input.backup_enabled ? 1 : 0);
      }
      const names = inputFiles && new Set(inputFiles.map((f) => f.filename));
      if (names && existing.files.some((f) => !names.has(f.filename))) {
        updates.push('files_removed_at = ?');
        params.push(now);
      }

      params.push(id);
      this.db.prepare(`UPDATE stashes SET ${updates.join(', ')} WHERE id = ?`).run(...params);

      if (inputFiles !== undefined) {
        this.db.prepare('DELETE FROM stash_files WHERE stash_id = ?').run(id);
        const insertFile = this.prepareInsertFile();
        // Per-file `updated_at` (#802): a file identical to the existing one of
        // the same name keeps its timestamp, everything else is changed now.
        const previous = new Map(existing.files.map((f) => [f.filename, f]));
        inputFiles.forEach((file, i) => {
          const prev = previous.get(file.filename);
          insertFile({
            ...file,
            id: crypto.randomUUID(),
            stash_id: id,
            sort_order: i,
            updated_at: prev && isSameFile(file, prev) && prev.updated_at ? prev.updated_at : now,
          });
        });
      }

      // Keep stash relations + FTS index inside the same transaction as the
      // version snapshot and stash mutation. A failure in either step now
      // rolls the whole update back, instead of leaving the stash in a
      // half-updated state where files changed but the FTS index still
      // points at the old content.
      const finalTags = input.tags !== undefined ? input.tags : existing.tags;
      this.updateStashRelations(id, finalTags);
      this.syncFtsIndex(id);
      if (input.links) this.knowledge.links.set(id, input.links, createdBy);
      return true;
    });

    if (!transaction.immediate()) return null;

    const updated = this.getStash(id);
    if (updated) {
      // Inside a restore nothing is committed yet; `restoreStashVersion` calls it.
      if (!this.db.inTransaction) this.knowledge.wrote(id, updated);
      this.fireMutation({ action: 'update', stashId: id, name: updated.name });
    }
    return updated;
  }

  deleteStash(
    id: string,
    context?: { source?: 'api' | 'mcp' | 'ui'; ip?: string; userAgent?: string },
  ): boolean {
    // Capture the name before the row is gone — the mutation event needs it
    // for the backup deletion commit message, and the deletion_audit row keeps
    // it after the stash is gone.
    const existing = this.db.prepare('SELECT name FROM stashes WHERE id = ?').get(id) as
      { name: string } | undefined;
    // Wrap the row delete + FTS cleanup + audit record so a mid-operation
    // failure does not leave the FTS index pointing at a stash row that no
    // longer exists, and the audit row is written iff the delete happened.
    const tx = this.db.transaction((stashId: string) => {
      const result = this.db.prepare('DELETE FROM stashes WHERE id = ?').run(stashId);
      if (result.changes > 0) {
        this.removeFtsIndex(stashId);
        // access_log CASCADEs with the stash, so it cannot preserve a record
        // of the deletion. deletion_audit has no FK and survives. Closes #42.
        this.db
          .prepare(
            `INSERT INTO deletion_audit (id, stash_id, stash_name, source, timestamp, ip, user_agent)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            crypto.randomUUID(),
            stashId,
            existing?.name || '',
            context?.source || 'api',
            new Date().toISOString(),
            context?.ip || null,
            context?.userAgent || null,
          );
      }
      return result.changes > 0;
    });
    const deleted = tx(id);
    if (deleted) {
      this.knowledge.wrote(id);
      this.fireMutation({ action: 'delete', stashId: id, name: existing?.name || '' });
    }
    return deleted;
  }

  archiveStash(id: string, archived: boolean): Stash | null {
    // Wrap existence check + UPDATE in a transaction so a concurrent DELETE
    // landing between the SELECT and the UPDATE cannot produce a "stash
    // archived OK" return for a row that no longer exists. The UPDATE alone
    // is idempotent (changes = 0 if the row vanished), so the practical
    // race window is small, but the contract is now correct.
    const tx = this.db.transaction((stashId: string, flag: number): boolean => {
      const exists = this.db.prepare('SELECT 1 FROM stashes WHERE id = ?').get(stashId);
      if (!exists) return false;
      this.db.prepare('UPDATE stashes SET archived = ? WHERE id = ?').run(flag, stashId);
      return true;
    });
    const ok = tx.immediate(id, archived ? 1 : 0);
    if (!ok) return null;
    const stash = this.getStash(id);
    if (stash) {
      this.knowledge.kick();
      this.fireMutation({ action: 'update', stashId: id, name: stash.name });
    }
    return stash;
  }

  /**
   * Flip the per-stash backup opt-out flag. Mirrors archiveStash(): no
   * version snapshot — the flag is sync bookkeeping, not stash content.
   * Turning it off makes the next sync remove the stash from the backup
   * repo (subject to the configured delete mode); turning it on re-adds it.
   */
  setStashBackupEnabled(id: string, enabled: boolean): Stash | null {
    const tx = this.db.transaction((stashId: string, flag: number): boolean => {
      const exists = this.db.prepare('SELECT 1 FROM stashes WHERE id = ?').get(stashId);
      if (!exists) return false;
      this.db.prepare('UPDATE stashes SET backup_enabled = ? WHERE id = ?').run(flag, stashId);
      return true;
    });
    const ok = tx.immediate(id, enabled ? 1 : 0);
    if (!ok) return null;
    const stash = this.getStash(id);
    if (stash) {
      this.fireMutation({ action: 'update', stashId: id, name: stash.name });
    }
    return stash;
  }

  /**
   * Flip the `archived` and/or `backup_enabled` flags together in a SINGLE
   * transaction, without a version snapshot. Use this for the PATCH flag-only
   * fast-path when both flags arrive at once: calling archiveStash() then
   * setStashBackupEnabled() would run two independent transactions, so a crash
   * (or concurrent DELETE) between them could leave one flag flipped and the
   * other not (BACKLOG #114). Pass only the flags you want to change; omit a
   * field to leave it untouched. Returns null if the stash does not exist or no
   * flag was supplied (nothing to do). Fires a single `update` mutation event,
   * matching the single-flag methods (one logical mutation per call).
   */
  setStashFlags(id: string, flags: { archived?: boolean; backup_enabled?: boolean }): Stash | null {
    const { archived, backup_enabled } = flags;
    if (archived === undefined && backup_enabled === undefined) return null;
    return this.setStashNotes(id, { archived, backup_enabled })?.stash ?? null;
  }

  /**
   * Store state, links and flags in one transaction without a new version:
   * `version`, `updated_at`, file dates and the search index stay as they are.
   * Returns null if the stash does not exist. Throws `LinkError` when a link
   * does not fit, with nothing stored.
   *
   * `changed` is the access-log action for the caller to write: `state`, or
   * `links` when only they changed, or null when both were stored already. Then
   * no mutation event is fired either, unless a flag came along (setting a flag
   * always fires, as in `archiveStash`).
   *
   * One exception makes a version (`changed` is `update`): a state that replaces
   * or removes what no `state` write put into `metadata.state`. That is a field
   * of the user and has to stay in the history.
   */
  setStashNotes(
    id: string,
    input: StashNotesInput,
    createdBy = 'system',
  ): { stash: Stash; changed: 'state' | 'links' | 'update' | null } | null {
    const sets: string[] = [];
    const values: (number | string | null)[] = [];
    if (input.archived !== undefined) {
      sets.push('archived = ?');
      values.push(input.archived ? 1 : 0);
    }
    if (input.backup_enabled !== undefined) {
      sets.push('backup_enabled = ?');
      values.push(input.backup_enabled ? 1 : 0);
    }
    const flagged = sets.length > 0;

    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare('SELECT metadata, state_written FROM stashes WHERE id = ?')
        .get(id) as { metadata: string; state_written: string | null } | undefined;
      if (!row) return null;
      const existing = safeParseMetadata(row.metadata);

      const metadata = withState(existing, input.state);
      const state = metadata !== existing;
      if (state && holdsOwnState(existing, row.state_written)) return 'own';
      if (state) {
        sets.push('metadata = ?');
        values.push(JSON.stringify(metadata));
      }
      // Also when `metadata.state` said the same already: now it is a state.
      if (input.state !== undefined) {
        sets.push('state_written = ?');
        values.push(input.state.trim() || null);
      }
      if (sets.length > 0) {
        this.db.prepare(`UPDATE stashes SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
      }
      if (input.state !== undefined) {
        // Version 1 has its row from the creation on. Left as it is, that row
        // would lose this state with the next version.
        this.db
          .prepare(
            `UPDATE stash_versions SET (metadata, state_written) =
               (SELECT metadata, state_written FROM stashes WHERE id = @id)
             WHERE stash_id = @id AND version = (SELECT version FROM stashes WHERE id = @id)`,
          )
          .run({ id });
      }
      const links = input.links ? this.knowledge.links.set(id, input.links, createdBy) : false;
      return { state, links };
    });
    const written = tx.immediate();
    if (!written) return null;
    if (written === 'own') {
      const updated = this.writeVersion(id, input, createdBy);
      return updated && { stash: updated, changed: 'update' };
    }
    const stash = this.getStash(id);
    if (!stash) return null;

    const changed = written.state ? 'state' : written.links ? 'links' : null;
    if (changed || flagged) {
      this.knowledge.kick();
      this.fireMutation({ action: 'update', stashId: id, name: stash.name });
    }
    return { stash, changed };
  }

  getAllTags(options?: { includeArchived?: boolean }): { tag: string; count: number }[] {
    // Default: exclude archived so the tag list matches the default stash list
    // (listStashes excludes archived unless ?archived=true). Callers that need
    // the legacy 'count everything' behaviour can opt in with
    // { includeArchived: true }.
    const includeArchived = options?.includeArchived ?? false;
    const sql = includeArchived
      ? 'SELECT tags FROM stashes'
      : 'SELECT tags FROM stashes WHERE archived = 0';
    const rows = this.db.prepare(sql).all() as { tags: string }[];
    const tagMap = new Map<string, number>();
    for (const row of rows) {
      const tags = safeParseTags(row.tags);
      for (const tag of tags) {
        tagMap.set(tag, (tagMap.get(tag) || 0) + 1);
      }
    }
    return Array.from(tagMap.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count);
  }

  getAllMetadataKeys(): string[] {
    const rows = this.db.prepare("SELECT metadata FROM stashes WHERE metadata != '{}'").all() as {
      metadata: string;
    }[];
    const keySet = new Set<string>();
    for (const row of rows) {
      const meta = safeParseMetadata(row.metadata);
      for (const key of Object.keys(meta)) {
        keySet.add(key);
      }
    }
    return Array.from(keySet).sort();
  }

  getTagGraph(options: TagGraphOptions = {}): TagGraphResult {
    const { tag, depth, min_weight, min_count, limit } = options;
    const safeDepth = Number.isFinite(depth) ? depth! : 1;
    const clampedDepth = Math.max(1, Math.min(safeDepth, 5));

    const totalCount = (this.db.prepare('SELECT COUNT(*) as c FROM stashes').get() as { c: number })
      .c;

    // When a focus tag is requested, only fetch rows that contain at least
    // one of the tags discovered during the BFS expansion — avoiding a full
    // table scan.  The unfiltered path (no `tag`) still scans all rows to
    // build the complete graph.
    let rows: { tags: string }[];
    if (tag) {
      rows = this.getTagGraphFocusRows(tag, clampedDepth);
      if (rows.length === 0) {
        return {
          nodes: [],
          edges: [],
          stash_count: totalCount,
          filter: { tag, depth: clampedDepth },
        };
      }
    } else {
      rows = this.db.prepare('SELECT tags FROM stashes').all() as { tags: string }[];
    }

    const tagCounts = new Map<string, number>();
    const edgeMap = new Map<string, number>();

    for (const row of rows) {
      const tags = safeParseTags(row.tags);
      for (const t of tags) {
        tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
      for (let i = 0; i < tags.length; i++) {
        for (let j = i + 1; j < tags.length; j++) {
          const key = JSON.stringify([tags[i], tags[j]].sort());
          edgeMap.set(key, (edgeMap.get(key) || 0) + 1);
        }
      }
    }

    // Parse all edges
    const allEdges: { source: string; target: string; weight: number }[] = [];
    for (const [key, weight] of edgeMap) {
      const [source, target] = JSON.parse(key) as [string, string];
      allEdges.push({ source, target, weight });
    }

    // Build adjacency for BFS traversal (focus-tag path only)
    let includedTags: Set<string> | null = null;

    if (tag) {
      // BFS from focus tag up to clampedDepth hops using the reduced edge set
      includedTags = new Set<string>();
      let frontier = new Set<string>([tag]);
      for (let d = 0; d <= clampedDepth; d++) {
        for (const t of frontier) {
          includedTags.add(t);
        }
        if (d === clampedDepth) break;
        const nextFrontier = new Set<string>();
        for (const edge of allEdges) {
          // Use explicit > 0 check: `min_weight = 0` is falsy but still a
          // legitimate "no minimum" value passed by MCP callers (the REST
          // route layer's parsePositiveInt converts 0 → undefined, but the
          // Zod schema for MCP tools accepts 0 directly).
          if (typeof min_weight === 'number' && min_weight > 0 && edge.weight < min_weight)
            continue;
          if (frontier.has(edge.source) && !includedTags.has(edge.target)) {
            nextFrontier.add(edge.target);
          }
          if (frontier.has(edge.target) && !includedTags.has(edge.source)) {
            nextFrontier.add(edge.source);
          }
        }
        frontier = nextFrontier;
      }
    }

    // Filter nodes
    let nodes = Array.from(tagCounts.entries()).map(([t, count]) => ({ tag: t, count }));

    if (includedTags) {
      nodes = nodes.filter((n) => includedTags!.has(n.tag));
    }
    if (typeof min_count === 'number' && min_count > 0) {
      nodes = nodes.filter((n) => n.count >= min_count);
    }
    nodes.sort((a, b) => b.count - a.count);
    if (typeof limit === 'number' && limit > 0) {
      nodes = nodes.slice(0, limit);
    }

    // Filter edges to only include nodes in the result set
    const nodeSet = new Set(nodes.map((n) => n.tag));
    let edges = allEdges.filter((e) => nodeSet.has(e.source) && nodeSet.has(e.target));
    if (typeof min_weight === 'number' && min_weight > 0) {
      edges = edges.filter((e) => e.weight >= min_weight);
    }
    edges.sort((a, b) => b.weight - a.weight);

    const result: TagGraphResult = { nodes, edges, stash_count: totalCount };
    if (tag) {
      result.filter = { tag, depth: clampedDepth };
    }
    return result;
  }

  /**
   * Fetch only the stash rows needed for a focus-tag BFS traversal.
   *
   * Iteratively expands from the seed tag by fetching rows that contain any
   * of the currently-known tags (via JSON-array LIKE match), collecting new
   * co-occurring tags at each hop, and stopping once the BFS frontier is
   * empty or `maxDepth` hops are exhausted.  Rows are deduplicated by stash
   * id so a stash that co-occurs with multiple frontier tags is only
   * returned once.
   *
   * This avoids scanning the full `stashes` table for every tag-graph
   * request that specifies a focus tag (Backlog #3).
   */
  private getTagGraphFocusRows(seedTag: string, maxDepth: number): { tags: string }[] {
    const seenIds = new Set<string>();
    const result: { tags: string }[] = [];
    // Known tags at each BFS depth; start with the seed
    let frontier = new Set<string>([seedTag]);
    const visitedTags = new Set<string>([seedTag]);

    for (let d = 0; d <= maxDepth; d++) {
      if (frontier.size === 0) break;

      // Build a LIKE pattern for each frontier tag to match JSON arrays.
      // Tags are stored as JSON arrays, e.g. '["foo","bar"]'. We match the
      // JSON-encoded '"<tag>"' anywhere in the JSON string. `tagLikePattern`
      // encodes a `"` or `\` inside the tag the way the column stores it and
      // escapes the LIKE wildcards (`% _ \`) for `ESCAPE '\\'` — a tag
      // literally containing `%`/`_` (both allowed by TagsSchema) would
      // otherwise over-match unrelated rows and pull spurious stashes into the
      // focus-tag BFS. Same helper as every other tag-LIKE in this file
      // (listStashes / getStashGraph) and search-store.ts.
      //
      // The patterns travel as ONE JSON-array parameter, unpacked by
      // `json_each`. One `tags LIKE ? OR …` term per frontier tag hit SQLite's
      // expression-depth cap (1000) — a frontier of 1000+ tags threw
      // `Expression tree is too large` — and would also hit the bound-parameter
      // cap past 32766. Same predicate, same full scan, same row order.
      const patterns = JSON.stringify(Array.from(frontier, tagLikePattern));

      const rows = this.db
        .prepare(
          `SELECT id, tags FROM stashes WHERE EXISTS (SELECT 1 FROM json_each(?) p WHERE stashes.tags LIKE p.value ESCAPE '\\')`,
        )
        .all(patterns) as { id: string; tags: string }[];

      const newFrontier = new Set<string>();
      for (const row of rows) {
        if (!seenIds.has(row.id)) {
          seenIds.add(row.id);
          result.push({ tags: row.tags });
        }
        if (d < maxDepth) {
          const tags = safeParseTags(row.tags);
          for (const t of tags) {
            if (!visitedTags.has(t)) {
              visitedTags.add(t);
              newFrontier.add(t);
            }
          }
        }
      }
      frontier = newFrontier;
    }

    return result;
  }

  // === Stash Relations ===

  private updateStashRelations(stashId: string, tags: string[]): void {
    // Delete old shared_tags relations for this stash
    this.db
      .prepare(
        "DELETE FROM stash_relations WHERE (source_stash_id = ? OR target_stash_id = ?) AND relation_type = 'shared_tags'",
      )
      .run(stashId, stashId);

    if (tags.length === 0) return;

    const rows = this.db.prepare('SELECT id, tags FROM stashes WHERE id != ?').all(stashId) as {
      id: string;
      tags: string;
    }[];
    const tagSet = new Set(tags);

    const insert = this.db.prepare(`
      INSERT INTO stash_relations (id, source_stash_id, target_stash_id, relation_type, weight, metadata)
      VALUES (?, ?, ?, 'shared_tags', ?, ?)
    `);

    for (const row of rows) {
      const otherTags = safeParseTags(row.tags);
      const shared = otherTags.filter((t) => tagSet.has(t));
      if (shared.length > 0) {
        const [src, tgt] = [stashId, row.id].sort();
        insert.run(
          crypto.randomUUID(),
          src,
          tgt,
          shared.length,
          JSON.stringify({ shared_tags: shared }),
        );
      }
    }
  }

  private tableExists(name: string): boolean {
    const row = this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(name);
    return !!row;
  }

  private rebuildStashRelations(): void {
    const rebuild = this.db.transaction(() => {
      if (this.tableExists('stash_relations')) {
        this.db.exec("DELETE FROM stash_relations WHERE relation_type = 'shared_tags'");
      }

      const stashes = this.db.prepare('SELECT id, tags FROM stashes').all() as {
        id: string;
        tags: string;
      }[];

      // Pre-build a Set per stash so the inner intersection check is O(m)
      // instead of O(m²) — reduces worst-case from O(n²·m²) to O(n²·m)
      // (Backlog #22). The n² pair loop is still needed to find all pairs;
      // a tag-inverted-index approach would reduce that too but is deferred.
      const parsed = stashes.map((s) => {
        const tags = safeParseTags(s.tags);
        return { id: s.id, tags, tagSet: new Set(tags) };
      });

      const insert = this.db.prepare(`
        INSERT INTO stash_relations (id, source_stash_id, target_stash_id, relation_type, weight, metadata)
        VALUES (?, ?, ?, 'shared_tags', ?, ?)
      `);

      for (let i = 0; i < parsed.length; i++) {
        for (let j = i + 1; j < parsed.length; j++) {
          // Intersect using the smaller set to iterate fewer items
          const [smaller, larger] =
            parsed[i].tagSet.size <= parsed[j].tagSet.size
              ? [parsed[i], parsed[j]]
              : [parsed[j], parsed[i]];
          const shared: string[] = [];
          for (const t of smaller.tagSet) {
            if (larger.tagSet.has(t)) shared.push(t);
          }
          if (shared.length > 0) {
            const [src, tgt] = [parsed[i].id, parsed[j].id].sort();
            insert.run(
              crypto.randomUUID(),
              src,
              tgt,
              shared.length,
              JSON.stringify({ shared_tags: shared }),
            );
          }
        }
      }
    });
    rebuild.immediate();
  }

  // === Stash Graph ===

  getStashGraph(options: StashGraphOptions = {}): StashGraphResult {
    const {
      mode = 'relations',
      since,
      until,
      tag,
      limit = DEFAULT_GRAPH_STASHES,
      include_versions = false,
      min_shared_tags = 1,
      include_archived = false,
    } = options;

    // Edge building below is O(n^2) over the fetched rows (shared-tag pairs +
    // temporal-proximity pairs), so the row cap is the only thing bounding the
    // work this endpoint can be made to do. An uncapped `limit` — or the
    // previous `limit <= 0` meaning "no LIMIT clause at all" — let a single
    // `read`-scope request (unauthenticated in open mode) pull every stash and
    // burn quadratic CPU. Clamp instead: the graph is a visualisation surface
    // where thousands of nodes are unreadable anyway, and the UI never sends a
    // limit (it uses the 200 default).
    const rowLimit = limit > 0 ? Math.min(limit, MAX_GRAPH_STASHES) : MAX_GRAPH_STASHES;

    // Fetch stashes with optional filters
    let query = `SELECT s.id, s.name, s.tags, s.created_at, s.updated_at, s.version, COUNT(sf.id) as file_count, COALESCE(SUM(${fileSizeSql('sf')}), 0) as total_size FROM stashes s LEFT JOIN stash_files sf ON sf.stash_id = s.id`;
    const conditions: string[] = [];
    const params: unknown[] = [];

    // Default: exclude archived so the graph matches the default stash list
    // and the tag list (listStashes / getAllTags both hide archived unless
    // asked). Archived stashes used to appear here with no visual distinction
    // and no way to filter them out, so node counts disagreed with the
    // sidebar. Opt back in with { include_archived: true }. BACKLOG #140.
    if (!include_archived) {
      conditions.push('s.archived = 0');
    }
    if (since) {
      conditions.push('s.created_at >= ?');
      params.push(since);
    }
    if (until) {
      conditions.push('s.created_at <= ?');
      params.push(until);
    }
    if (tag) {
      conditions.push("s.tags LIKE ? ESCAPE '\\'");
      params.push(tagLikePattern(tag));
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    query += ' GROUP BY s.id ORDER BY s.updated_at DESC LIMIT ?';
    params.push(rowLimit);

    const stashRows = this.db.prepare(query).all(...params) as {
      id: string;
      name: string;
      tags: string;
      created_at: string;
      updated_at: string;
      version: number;
      file_count: number;
      total_size: number;
    }[];

    if (stashRows.length === 0) {
      return { nodes: [], edges: [], time_range: { min: '', max: '' }, total_stashes: 0 };
    }

    const stashIds = new Set(stashRows.map((r) => r.id));
    const nodes: StashGraphNode[] = [];
    const edges: StashGraphEdge[] = [];

    // Time range
    const timestamps = stashRows.map((r) => r.created_at).sort();
    const timeRange = { min: timestamps[0], max: timestamps[timestamps.length - 1] };

    // Add stash nodes
    const tagCounts = new Map<string, number>();
    const stashTagMap = new Map<string, string[]>();

    for (const row of stashRows) {
      const stashTags = safeParseTags(row.tags);
      stashTagMap.set(row.id, stashTags);

      nodes.push({
        id: row.id,
        type: 'stash',
        label: row.name || 'Untitled',
        created_at: row.created_at,
        updated_at: row.updated_at,
        version: row.version,
        file_count: row.file_count,
        total_size: row.total_size,
        tags: stashTags,
      });

      for (const t of stashTags) {
        tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
    }

    // Add tag nodes (only tags used by multiple stashes or in focus)
    for (const [tagName, count] of tagCounts) {
      nodes.push({
        id: `tag:${tagName}`,
        type: 'tag',
        label: tagName,
        count,
      });
    }

    // Add stash→tag edges
    for (const row of stashRows) {
      const stashTags = stashTagMap.get(row.id) || [];
      for (const t of stashTags) {
        edges.push({
          source: row.id,
          target: `tag:${t}`,
          type: 'has_tag',
          weight: 1,
        });
      }
    }

    // Add shared_tags edges from precomputed relations
    const relations = this.db
      .prepare(
        `
      SELECT source_stash_id, target_stash_id, weight, metadata
      FROM stash_relations
      WHERE relation_type = 'shared_tags' AND weight >= ?
    `,
      )
      .all(min_shared_tags) as {
      source_stash_id: string;
      target_stash_id: string;
      weight: number;
      metadata: string;
    }[];

    for (const rel of relations) {
      if (stashIds.has(rel.source_stash_id) && stashIds.has(rel.target_stash_id)) {
        const meta = safeParseMetadata(rel.metadata);
        const sharedTags = Array.isArray(meta.shared_tags)
          ? ((meta.shared_tags as unknown[]).filter((t) => typeof t === 'string') as string[])
          : [];
        edges.push({
          source: rel.source_stash_id,
          target: rel.target_stash_id,
          type: 'shared_tags',
          weight: rel.weight,
          metadata: { shared_tags: sharedTags },
        });
      }
    }

    // Temporal proximity edges (stashes created/updated within 24h of each other)
    if (mode === 'timeline' || mode === 'relations') {
      const TEMPORAL_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
      for (let i = 0; i < stashRows.length; i++) {
        for (let j = i + 1; j < stashRows.length; j++) {
          const t1 = new Date(stashRows[i].created_at).getTime();
          const t2 = new Date(stashRows[j].created_at).getTime();
          const delta = Math.abs(t1 - t2);
          if (delta <= TEMPORAL_WINDOW_MS && delta > 0) {
            edges.push({
              source: stashRows[i].id,
              target: stashRows[j].id,
              type: 'temporal_proximity',
              weight: Math.max(0.1, 1 - delta / TEMPORAL_WINDOW_MS),
              metadata: { time_delta_hours: Math.round((delta / (60 * 60 * 1000)) * 10) / 10 },
            });
          }
        }
      }
    }

    // Version nodes & edges
    if (include_versions) {
      // Batch-load every stash's versions in a single query grouped by
      // stash_id (preserving the per-stash `version ASC` order) instead of one
      // query per row (former N+1 pattern). Bounded by the graph `limit`.
      // Mirrors getFileInfoByStash / the search-store batch loads.
      const versionsByStash = new Map<
        string,
        {
          id: string;
          version: number;
          created_by: string;
          created_at: string;
          change_summary: string;
        }[]
      >();
      const stashIdList = stashRows.map((r) => r.id);
      if (stashIdList.length > 0) {
        const placeholders = stashIdList.map(() => '?').join(', ');
        const versionRows = this.db
          .prepare(
            `
          SELECT id, stash_id, version, created_by, created_at, change_summary
          FROM stash_versions WHERE stash_id IN (${placeholders})
          ORDER BY stash_id, version ASC
        `,
          )
          .all(...stashIdList) as {
          id: string;
          stash_id: string;
          version: number;
          created_by: string;
          created_at: string;
          change_summary: string;
        }[];
        for (const { stash_id, ...v } of versionRows) {
          let list = versionsByStash.get(stash_id);
          if (!list) {
            list = [];
            versionsByStash.set(stash_id, list);
          }
          list.push(v);
        }
      }

      for (const row of stashRows) {
        const versions = versionsByStash.get(row.id) ?? [];

        let prevNodeId = row.id; // current stash is the "head"
        for (let vi = versions.length - 1; vi >= 0; vi--) {
          const v = versions[vi];
          const vNodeId = `version:${v.id}`;
          nodes.push({
            id: vNodeId,
            type: 'version',
            label: `v${v.version}`,
            version_number: v.version,
            created_by: v.created_by,
            created_at: v.created_at,
            change_summary: safeParseMetadata(v.change_summary),
          });
          edges.push({
            source: vNodeId,
            target: prevNodeId,
            type: 'version_of',
            weight: 1,
          });
          prevNodeId = vNodeId;
        }
      }
    }

    // Count over the same population the nodes were drawn from, otherwise the
    // "N of TOTAL" truncation hint counts stashes the graph deliberately hides.
    const totalStashes = (
      this.db
        .prepare(
          include_archived
            ? 'SELECT COUNT(*) as c FROM stashes'
            : 'SELECT COUNT(*) as c FROM stashes WHERE archived = 0',
        )
        .get() as { c: number }
    ).c;

    return { nodes, edges, time_range: timeRange, total_stashes: totalStashes };
  }

  getStats(): {
    totalStashes: number;
    totalFiles: number;
    totalBytes: number;
    topLanguages: { language: string; count: number }[];
  } {
    const totalStashes = (
      this.db.prepare('SELECT COUNT(*) as c FROM stashes').get() as { c: number }
    ).c;
    const totalFiles = (
      this.db.prepare('SELECT COUNT(*) as c FROM stash_files').get() as { c: number }
    ).c;
    // Same measure as the per-file `size` and the list view's `total_size`
    // (`LENGTH(content)`, decoded bytes for base64 files), so the Storage total
    // agrees with what the cards and the viewer already report instead of
    // introducing a second definition.
    const totalBytes = (
      this.db.prepare(`SELECT COALESCE(SUM(${fileSizeSql()}), 0) as c FROM stash_files`).get() as {
        c: number;
      }
    ).c;

    const langRows = this.db
      .prepare(
        "SELECT language, COUNT(*) as count FROM stash_files WHERE language != '' GROUP BY language ORDER BY count DESC LIMIT 10",
      )
      .all() as { language: string; count: number }[];

    return { totalStashes, totalFiles, totalBytes, topLanguages: langRows };
  }

  /** Apart from `getStats`, which the health check and an MCP tool answer with. */
  getStoreHints(): StoreHints {
    return readStoreHints(this.db);
  }

  // === Version History ===
  // Delegated to VersionStore (src/server/stores/version-store.ts).

  getStashVersions(
    stashId: string,
    options?: { limit?: number; offset?: number },
  ): StashVersionListItem[] {
    return this.versions.getStashVersions(stashId, options);
  }

  getStashVersion(stashId: string, version: number): StashVersion | null {
    return this.versions.getStashVersion(stashId, version, (id) => this.getStash(id));
  }

  restoreStashVersion(stashId: string, version: number, createdBy = 'system'): Stash | null {
    const stash = this.versions.restoreStashVersion(
      stashId,
      version,
      (id) => this.getStash(id),
      createdBy,
    );
    if (stash) this.knowledge.wrote(stashId, stash);
    return stash;
  }

  // === API Token Management ===
  // Delegated to TokenStore (src/server/stores/token-store.ts).

  createApiToken(label: string, scopes: TokenScope[], expiresInDays?: number | null) {
    return this.tokens.createApiToken(label, scopes, expiresInDays);
  }

  listApiTokens(): ApiTokenListItem[] {
    return this.tokens.listApiTokens();
  }

  deleteApiToken(id: string): boolean {
    return this.tokens.deleteApiToken(id);
  }

  apiTokenLabel(id: string): string {
    return this.tokens.labelOf(id);
  }

  validateApiToken(token: string) {
    return this.tokens.validateApiToken(token);
  }

  // === Admin Session Management ===
  // Delegated to SessionStore (src/server/stores/session-store.ts).

  createAdminSession(hours: number, password: string) {
    return this.sessions.createAdminSession(hours, password);
  }

  validateAdminSession(token: string, password: string) {
    return this.sessions.validateAdminSession(token, password);
  }

  deleteAdminSession(token: string): boolean {
    return this.sessions.deleteAdminSession(token);
  }

  cleanExpiredSessions(): number {
    return this.sessions.cleanExpiredSessions();
  }

  // === Data Export/Import ===

  exportAllData(): {
    stashes: Record<string, unknown>[];
    stash_files: Record<string, unknown>[];
    stash_versions: Record<string, unknown>[];
    stash_version_files: Record<string, unknown>[];
    stash_links: Record<string, unknown>[];
    map_places: Record<string, unknown>[];
  } {
    const stashes = this.db.prepare('SELECT * FROM stashes').all() as Record<string, unknown>[];
    const stash_files = this.db.prepare('SELECT * FROM stash_files').all() as Record<
      string,
      unknown
    >[];
    const stash_versions = this.db.prepare('SELECT * FROM stash_versions').all() as Record<
      string,
      unknown
    >[];
    const stash_version_files = this.db
      .prepare('SELECT * FROM stash_version_files')
      .all() as Record<string, unknown>[];
    const stash_links = this.db.prepare('SELECT * FROM stash_links').all() as Record<
      string,
      unknown
    >[];
    const map_places = this.db.prepare('SELECT * FROM map_places').all() as Record<
      string,
      unknown
    >[];
    return { stashes, stash_files, stash_versions, stash_version_files, stash_links, map_places };
  }

  /**
   * Replace stash data with the contents of an export ZIP.
   *
   * Wipes (in order): `stash_version_files`, `stash_versions`, `access_log`,
   * `stash_files`, `stashes`, `stash_relations` (if present),
   * `stashes_fts` (if present). Links, map places and the knowledge index go
   * with the stashes by cascade. Reinserts the supplied records and rebuilds
   * the FTS index and stash-relations table; the knowledge index is left to its
   * builder.
   *
   * Links and places are optional (older exports have none) and expected to be
   * checked: `import-knowledge.ts` skips and counts the rows that do not fit.
   *
   * **Auth tables are preserved on purpose**: `admin_sessions` and
   * `api_tokens` are NOT cleared. This means:
   *  - The admin executing the import is not logged out by their own action.
   *  - Existing API tokens keep working against the freshly imported data,
   *    so background agents survive the swap.
   *  - However, foreign exports (a ZIP produced on a different server) do
   *    NOT bring their tokens / sessions across — the operator must
   *    re-issue tokens and re-login on the target server if needed.
   *
   * If you need a clean-slate import, manually clear `api_tokens` /
   * `admin_sessions` before calling this method. Closes BACKLOG #83.
   */
  importAllData(data: {
    stashes: Record<string, unknown>[];
    stash_files: Record<string, unknown>[];
    stash_versions?: Record<string, unknown>[];
    stash_version_files?: Record<string, unknown>[];
    stash_links?: Record<string, unknown>[];
    map_places?: Record<string, unknown>[];
  }): { stashes: number; files: number; versions: number; versionFiles: number } {
    const tx = this.db.transaction(() => {
      // Clear existing data (order matters for foreign keys)
      this.db.exec('DELETE FROM stash_version_files');
      this.db.exec('DELETE FROM stash_versions');
      this.db.exec('DELETE FROM access_log');
      this.db.exec('DELETE FROM stash_files');
      this.db.exec('DELETE FROM stashes');

      // Also clear stash_relations and FTS index
      if (this.tableExists('stash_relations')) {
        this.db.exec('DELETE FROM stash_relations');
      }
      if (this.tableExists('stashes_fts')) {
        this.db.exec('DELETE FROM stashes_fts');
      }

      let stashCount = 0;
      let fileCount = 0;
      let versionCount = 0;
      let versionFileCount = 0;

      // Prepare statements once outside loops for performance
      const insertStash = this.db.prepare(`
        INSERT INTO stashes (id, name, description, tags, metadata, version, archived, backup_enabled, created_at, updated_at, state_written, files_removed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertFile = this.db.prepare(`
        INSERT INTO stash_files (id, stash_id, filename, content, language, sort_order, attachment, encoding, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertVersion = this.db.prepare(`
        INSERT INTO stash_versions (id, stash_id, name, description, tags, metadata, version, created_by, created_at, change_summary, started_at, state_written)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertLink = this.db.prepare(`
        INSERT INTO stash_links (stash_id, target_id, kind, created_by, created_at)
        VALUES (?, ?, ?, ?, ?)
      `);
      const insertPlace = this.db.prepare(
        'INSERT INTO map_places (stash_id, cell, placed_at) VALUES (?, ?, ?)',
      );
      const insertVersionFile = this.db.prepare(`
        INSERT INTO stash_version_files (id, version_id, filename, content, language, sort_order, attachment, encoding)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      // Exports from before #802 carry no file updated_at — fall back to the
      // stash's own timestamp, like the migration backfill does.
      const stashUpdatedAt = new Map<unknown, unknown>(
        data.stashes.map((s) => [s.id, s.updated_at]),
      );

      // Insert stashes
      // Coerce archived strictly: only true/1 mean archived. Strings like
      // "false" / "0" must NOT be treated as truthy (they are by `?:`).
      for (const s of data.stashes) {
        const archivedFlag = s.archived === true || s.archived === 1 ? 1 : 0;
        // backup_enabled defaults to ON; only an explicit false/0 opts out
        // (older exports without the column stay opted in).
        const backupFlag = s.backup_enabled === false || s.backup_enabled === 0 ? 0 : 1;
        insertStash.run(
          s.id,
          s.name,
          s.description,
          s.tags,
          s.metadata,
          s.version ?? 1,
          archivedFlag,
          backupFlag,
          s.created_at,
          s.updated_at,
          s.state_written ?? null,
          s.files_removed_at ?? null,
        );
        stashCount++;
      }

      // Insert stash files
      for (const f of data.stash_files) {
        const file = importedFileFields(f);
        insertFile.run(
          f.id,
          f.stash_id,
          f.filename,
          file.content,
          f.language,
          f.sort_order,
          file.attachment,
          file.encoding,
          (typeof f.updated_at === 'string' && f.updated_at) ||
            stashUpdatedAt.get(f.stash_id) ||
            '',
        );
        fileCount++;
      }

      // Insert stash versions (including change_summary)
      if (data.stash_versions) {
        for (const v of data.stash_versions) {
          insertVersion.run(
            v.id,
            v.stash_id,
            v.name,
            v.description,
            v.tags,
            v.metadata,
            v.version,
            v.created_by,
            v.created_at,
            v.change_summary ?? '{}',
            v.started_at ?? null,
            v.state_written ?? null,
          );
          versionCount++;
        }
      }

      // Insert stash version files
      if (data.stash_version_files) {
        for (const vf of data.stash_version_files) {
          const file = importedFileFields(vf);
          insertVersionFile.run(
            vf.id,
            vf.version_id,
            vf.filename,
            file.content,
            vf.language,
            vf.sort_order,
            file.attachment,
            file.encoding,
          );
          versionFileCount++;
        }
      }

      for (const l of data.stash_links ?? []) {
        insertLink.run(l.stash_id, l.target_id, l.kind, l.created_by ?? '', l.created_at);
      }
      for (const p of data.map_places ?? []) insertPlace.run(p.stash_id, p.cell, p.placed_at);

      return {
        stashes: stashCount,
        files: fileCount,
        versions: versionCount,
        versionFiles: versionFileCount,
      };
    });

    const result = tx();
    // The import wiped access_log, so the prune counter would otherwise carry
    // a stale count into an empty table.
    this.accessLogWrites = 0;
    // Both rebuild calls run after the transaction commits; isolate failures so
    // a broken FTS/relations rebuild cannot roll back the successfully imported
    // data. Closes BACKLOG #74.
    try {
      this.rebuildFtsIndex();
    } catch (err) {
      console.error('[clawstash] rebuildFtsIndex failed after import:', err);
    }
    try {
      this.rebuildStashRelations();
    } catch (err) {
      console.error('[clawstash] rebuildStashRelations failed after import:', err);
    }
    this.knowledge.reset();
    this.fireMutation({ action: 'import' });
    return result;
  }

  // === GitHub Backup ===
  // Delegated to BackupStore (src/server/stores/backup-store.ts). Refs #108.

  getAppSetting(key: string): string | null {
    return this.backup.getAppSetting(key);
  }

  setAppSetting(key: string, value: string): void {
    this.backup.setAppSetting(key, value);
  }

  deleteAppSetting(key: string): void {
    this.backup.deleteAppSetting(key);
  }

  getBackupState(stashId: string): BackupStashState | null {
    return this.backup.getBackupState(stashId);
  }

  listBackupStates(): BackupStashState[] {
    return this.backup.listBackupStates();
  }

  markBackupPending(stashId: string, stashName: string): void {
    this.backup.markBackupPending(stashId, stashName);
  }

  markBackupPendingDelete(stashId: string, stashName: string): void {
    this.backup.markBackupPendingDelete(stashId, stashName);
  }

  setBackupStatesSyncing(stashIds: string[]): void {
    this.backup.setBackupStatesSyncing(stashIds);
  }

  recordBackupSuccess(
    stashId: string,
    info: { stashName: string; contentHash: string; commitSha: string | null; syncedAt: string },
  ): void {
    this.backup.recordBackupSuccess(stashId, info);
  }

  recordBackupErrors(stashIds: string[], error: string): void {
    this.backup.recordBackupErrors(stashIds, error);
  }

  deleteBackupState(stashId: string): void {
    this.backup.deleteBackupState(stashId);
  }

  listBackupCandidates(): BackupCandidate[] {
    return this.backup.listBackupCandidates();
  }

  insertBackupLogEntries(entries: Omit<BackupLogEntry, 'id'>[]): void {
    this.backup.insertBackupLogEntries(entries);
  }

  getBackupLog(options: { stashId?: string; limit?: number } = {}): BackupLogEntry[] {
    return this.backup.getBackupLog(options);
  }

  close() {
    this.db.close();
  }
}
