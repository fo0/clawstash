import type Database from 'better-sqlite3';
import crypto from 'crypto';
import type {
  Stash,
  StashVersion,
  StashVersionFile,
  StashVersionListItem,
  UpdateStashInput,
} from '../db-types';
import { safeParseTags, safeParseMetadata } from './_parsers';
import { fileSizeSql, toFileEncoding, type FileEncoding } from '../file-encoding';

/**
 * Stash version history and restore (refs #144).
 *
 * Extracted from ClawStashDB as the second of two store splits. The
 * behaviour is bit-for-bit identical to the prior inlined implementation
 * — characterization tests in src/server/__tests__/db-versions.test.ts
 * pin the contract.
 *
 * `restoreStashVersion` needs to call `updateStash` (which still lives on
 * ClawStashDB because it touches stashes / stash_files / FTS sync). The
 * store therefore accepts an `update` callback in its constructor; the
 * caller wires it to `ClawStashDB`.
 */
export type StashUpdater = (
  stashId: string,
  input: UpdateStashInput,
  createdBy: string,
  /** `state_written` of the version restored. */
  stateWritten: string | null,
) => Stash | null;

/**
 * Default retention cap for `stash_versions`, per stash (refs #535).
 *
 * Deliberately generous: a cap deletes user data, so the default must not
 * silently discard history anyone still expects to find. 200 snapshots cover
 * a very long editing tail — a stash an agent rewrites daily keeps more than
 * half a year of history — while still bounding the unbounded growth the
 * table had before.
 */
export const DEFAULT_STASH_VERSION_LIMIT = 200;

/**
 * Resolve `STASH_VERSION_LIMIT` into an effective per-stash cap.
 *
 * - unset / empty -> `DEFAULT_STASH_VERSION_LIMIT`
 * - `0` -> unlimited, pruning is fully disabled
 * - any other non-negative integer -> that many snapshots per stash
 * - anything else (negative, fractional, NaN, `"abc"`) -> the default
 *
 * The fallback is deliberate and mirrors `ADMIN_SESSION_HOURS`: a typo must
 * land on the safe documented default, never on an accidental cap of 1 that
 * would prune a stash down to a single snapshot on its next update.
 */
export function resolveStashVersionLimit(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_STASH_VERSION_LIMIT;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return DEFAULT_STASH_VERSION_LIMIT;
  return parsed;
}

/**
 * A stored row says when its version *ended* and who wrote the one after it.
 * So a version's own start and author stand in the row before it. The row of
 * version 1 is no such row: it usually carries its own creation, and only where
 * the first update wrote it, the end of version 1.
 */
function rowBeforeSql(alias: string, column: 'created_at' | 'created_by'): string {
  return `(SELECT p.${column} FROM stash_versions p WHERE p.stash_id = ${alias}.stash_id
           AND p.version = ${alias}.version - 1 AND p.version > 1 LIMIT 1)`;
}

/**
 * When the version in a row of `stash_versions` began; NULL when unknown.
 * `started_at` is stored since migration 15, a row written by an older server
 * lacks it.
 */
export function versionStartSql(alias: string): string {
  return `COALESCE(${alias}.started_at,
           CASE ${alias}.version
             WHEN 1 THEN (SELECT o.created_at FROM stashes o WHERE o.id = ${alias}.stash_id)
             ELSE ${rowBeforeSql(alias, 'created_at')} END)`;
}

export class VersionStore {
  private readonly versionLimit: number;

  constructor(
    private readonly db: Database.Database,
    private readonly update: StashUpdater,
    versionLimit: number = resolveStashVersionLimit(process.env.STASH_VERSION_LIMIT),
  ) {
    this.versionLimit = versionLimit;
  }

  /**
   * List a stash's versions, newest first.
   *
   * The optional `limit` / `offset` enable pagination for stashes with a very
   * large version history (BACKLOG #8). When neither is supplied the full list
   * is returned (backward compatible — SQLite reads `LIMIT -1` as "no limit").
   *
   * The synthetic "current" (live) row — prepended when the live stash is
   * newer than the latest stored snapshot — only belongs at the very top, so
   * it is added on the first page (offset 0) only. To keep paging consistent,
   * that synthetic row occupies one logical slot: on the first page it consumes
   * one slot of the requested `limit`, and on any later page the SQL `OFFSET`
   * is shifted back by one to account for it. `LIMIT`/`OFFSET` are pushed into
   * SQL so the `GROUP BY` aggregation stays bounded by the page size on later
   * pages instead of scanning the whole version history.
   */
  getStashVersions(
    stashId: string,
    options?: { limit?: number; offset?: number },
  ): StashVersionListItem[] {
    const offset = options?.offset !== undefined && options.offset > 0 ? options.offset : 0;
    const limit = options?.limit !== undefined && options.limit > 0 ? options.limit : undefined;

    // Determine whether a synthetic "current" row belongs at the top. It does
    // when the live stash is newer than the latest stored snapshot. Computed
    // up front so the SQL window can reserve its slot.
    const stashRow = this.db
      .prepare('SELECT id, name, description, version, updated_at FROM stashes WHERE id = ?')
      .get(stashId) as
      | { id: string; name: string; description: string; version: number; updated_at: string }
      | undefined;

    const latestStored = this.db
      .prepare('SELECT MAX(version) as v FROM stash_versions WHERE stash_id = ?')
      .get(stashId) as { v: number | null };

    const hasCurrentRow = !!stashRow && stashRow.version > (latestStored.v ?? 0);

    // The synthetic row sits in one logical slot at the very top. On the first
    // page (offset 0) it consumes one slot of the limit; on later pages the SQL
    // offset must be shifted back by one to keep the page boundaries aligned.
    const sqlOffset = hasCurrentRow && offset > 0 ? offset - 1 : offset;
    let sqlLimit = limit;
    if (hasCurrentRow && limit !== undefined && offset === 0) {
      sqlLimit = limit - 1;
    }

    const rows =
      sqlLimit === 0
        ? []
        : (this.db
            .prepare(
              `
      SELECT sv.*, COUNT(svf.id) as file_count, COALESCE(SUM(${fileSizeSql('svf')}), 0) as total_size,
        ${versionStartSql('sv')} as began, ${rowBeforeSql('sv', 'created_by')} as writer
      FROM stash_versions sv
      LEFT JOIN stash_version_files svf ON svf.version_id = sv.id
      WHERE sv.stash_id = ?
      GROUP BY sv.id
      ORDER BY sv.version DESC
      LIMIT ? OFFSET ?
    `,
            )
            .all(stashId, sqlLimit ?? -1, sqlOffset) as Record<string, unknown>[]);

    const versions: StashVersionListItem[] = rows.map((row) => {
      const version = row.version as number;
      const startedAt = row.began as string | null;
      return {
        id: row.id as string,
        stash_id: row.stash_id as string,
        name: (row.name as string) || '',
        description: (row.description as string) || '',
        version,
        created_by: (row.created_by as string) || '',
        created_at: row.created_at as string,
        started_at: startedAt,
        written_by:
          (row.writer as string | null) ||
          this.firstWriter(stashId, version, startedAt, row.created_at as string),
        file_count: row.file_count as number,
        total_size: row.total_size as number,
      };
    });

    // Prepend the live row on the first page only.
    if (hasCurrentRow && stashRow && offset === 0) {
      const fileStats = this.db
        .prepare(
          `SELECT COUNT(*) as file_count, COALESCE(SUM(${fileSizeSql()}), 0) as total_size FROM stash_files WHERE stash_id = ?`,
        )
        .get(stashId) as { file_count: number; total_size: number };

      const previous = this.db
        .prepare('SELECT created_by FROM stash_versions WHERE stash_id = ? AND version = ?')
        .get(stashId, stashRow.version - 1) as { created_by: string } | undefined;

      versions.unshift({
        id: `current-${stashId}`,
        stash_id: stashId,
        name: stashRow.name || '',
        description: stashRow.description || '',
        version: stashRow.version,
        created_by: 'current',
        created_at: stashRow.updated_at,
        started_at: stashRow.updated_at,
        written_by:
          (stashRow.version > 2 && previous?.created_by) ||
          this.firstWriter(stashId, stashRow.version, stashRow.updated_at),
        file_count: fileStats.file_count,
        total_size: fileStats.total_size,
      });
    }

    return versions;
  }

  /**
   * Who wrote version 1 or 2: no version row says so, the access log does as
   * long as it holds the line. `null` for every other version.
   */
  private firstWriter(
    stashId: string,
    version: number,
    startedAt: string | null,
    endedAt?: string,
  ): string | null {
    if (version === 1) {
      const row = this.db
        .prepare("SELECT source FROM access_log WHERE stash_id = ? AND action = 'create' LIMIT 1")
        .get(stashId) as { source: string } | undefined;
      return row?.source ?? null;
    }
    if (version !== 2 || startedAt === null) return null;
    const row = this.db
      .prepare(
        `SELECT source FROM access_log
         WHERE stash_id = @stashId AND (action = 'update' OR action LIKE 'restore_version:%')
           AND timestamp >= @startedAt AND (@endedAt IS NULL OR timestamp < @endedAt)
         ORDER BY timestamp LIMIT 1`,
      )
      .get({ stashId, startedAt, endedAt: endedAt ?? null }) as { source: string } | undefined;
    return row?.source ?? null;
  }

  getStashVersion(
    stashId: string,
    version: number,
    getStash: (id: string) => Stash | null,
  ): StashVersion | null {
    const row = this.db
      .prepare('SELECT * FROM stash_versions WHERE stash_id = ? AND version = ?')
      .get(stashId, version) as Record<string, unknown> | undefined;

    if (row) {
      const files: StashVersionFile[] = (
        this.db
          .prepare(
            'SELECT filename, content, language, sort_order, attachment, encoding FROM stash_version_files WHERE version_id = ? ORDER BY sort_order',
          )
          .all(row.id as string) as Record<string, unknown>[]
      ).map((f) => ({
        filename: f.filename as string,
        content: (f.content as string) ?? '',
        language: (f.language as string) || '',
        sort_order: (f.sort_order as number) ?? 0,
        attachment: f.attachment === 1,
        encoding: toFileEncoding(f.encoding),
      }));

      return {
        id: row.id as string,
        stash_id: row.stash_id as string,
        name: (row.name as string) || '',
        description: (row.description as string) || '',
        tags: safeParseTags(row.tags),
        metadata: safeParseMetadata(row.metadata),
        version: row.version as number,
        created_by: (row.created_by as string) || '',
        created_at: row.created_at as string,
        files,
      };
    }

    // If not in version history, check if it matches the current live version.
    // Delegated to a getStash callback so this module does not need to
    // duplicate the stash-row → Stash mapping. The caller wires it to
    // ClawStashDB.getStash.bind(db).
    const stash = getStash(stashId);
    if (stash && stash.version === version) {
      return {
        id: `current-${stashId}`,
        stash_id: stashId,
        name: stash.name,
        description: stash.description,
        tags: stash.tags,
        metadata: stash.metadata,
        version: stash.version,
        created_by: 'current',
        created_at: stash.updated_at,
        files: stash.files.map((f) => ({
          filename: f.filename,
          content: f.content,
          language: f.language,
          sort_order: f.sort_order,
          attachment: f.attachment,
          encoding: f.encoding,
        })),
      };
    }

    return null;
  }

  /**
   * Helper used internally by ClawStashDB.createStash + .updateStash to
   * snapshot a version row + its files inside the caller's transaction.
   * Kept on the store so the SQL lives next to the read paths.
   *
   * The caller is responsible for being inside a db.transaction() — this
   * method does NOT open its own.
   */
  insertVersionSnapshot(args: {
    stashId: string;
    name: string;
    description: string;
    tagsJson: string;
    metadataJson: string;
    /** `stashes.state_written` as it is with this metadata. */
    stateWritten: string | null;
    version: number;
    createdBy: string;
    createdAt: string;
    /** When this version began. */
    startedAt: string;
    changeSummaryJson: string;
    files: {
      filename: string;
      content: string;
      language: string;
      sort_order: number;
      attachment?: boolean;
      encoding?: FileEncoding;
    }[];
  }): string {
    const versionId = crypto.randomUUID();
    this.db
      .prepare(
        `
      INSERT INTO stash_versions (id, stash_id, name, description, tags, metadata, version, created_by, created_at, change_summary, started_at, state_written)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        versionId,
        args.stashId,
        args.name,
        args.description,
        args.tagsJson,
        args.metadataJson,
        args.version,
        args.createdBy,
        args.createdAt,
        args.changeSummaryJson,
        args.startedAt,
        args.stateWritten,
      );

    const insertVersionFile = this.db.prepare(`
      INSERT INTO stash_version_files (id, version_id, filename, content, language, sort_order, attachment, encoding)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const file of args.files) {
      insertVersionFile.run(
        crypto.randomUUID(),
        versionId,
        file.filename,
        file.content,
        file.language,
        file.sort_order,
        file.attachment ? 1 : 0,
        toFileEncoding(file.encoding),
      );
    }

    // Enforce the retention cap for exactly this stash, inside the caller's
    // transaction (refs #535). Incremental by design: pruning is attached to
    // the user action that just added a snapshot, so it never runs as a
    // start-up sweep over the whole table.
    this.pruneVersions(args.stashId);

    return versionId;
  }

  /**
   * Drop the oldest snapshots of one stash beyond `versionLimit`.
   *
   * Scoped to a single `stash_id` and called only right after that stash got a
   * new snapshot — there is no bulk pass over other stashes, and no migration
   * deletes rows (migrations stay append-only). `stash_version_files` rows go
   * with their parent via `ON DELETE CASCADE` (`foreign_keys = ON`).
   *
   * `versionLimit === 0` disables pruning entirely, so an operator who wants
   * unbounded history keeps exactly today's behaviour.
   *
   * Runs inside the caller's transaction — it does NOT open its own.
   */
  private pruneVersions(stashId: string): void {
    if (this.versionLimit <= 0) return;

    const result = this.db
      .prepare(
        `
      DELETE FROM stash_versions
      WHERE stash_id = ?
        AND id NOT IN (
          SELECT id FROM stash_versions
          WHERE stash_id = ?
          ORDER BY version DESC
          LIMIT ?
        )
    `,
      )
      .run(stashId, stashId, this.versionLimit);

    if (result.changes > 0) {
      // Deleting user data is never silent: say how much went, for which
      // stash, and which limit caused it.
      //
      // stderr, not stdout: this store also runs inside the stdio MCP process
      // (`npm run mcp` → src/server/mcp.ts), where stdout IS the JSON-RPC
      // channel. A prune is triggered by the very writes an agent performs
      // over MCP (create_stash / update_stash → insertVersionSnapshot), so a
      // `console.log` here injects a non-JSON line into the protocol stream
      // and breaks the session. Every other diagnostic on this path already
      // uses console.error/warn for the same reason.
      console.error(
        `[DB] Pruned ${result.changes} version snapshot(s) of stash ${stashId} (STASH_VERSION_LIMIT=${this.versionLimit})`,
      );
    }
  }

  restoreStashVersion(
    stashId: string,
    version: number,
    getStash: (id: string) => Stash | null,
    createdBy = 'system',
  ): Stash | null {
    // Wrap fetch + write in a single transaction so a concurrent updateStash
    // between the version snapshot read and the restore write cannot silently
    // win (which would leave the user with neither the requested version nor
    // their previous content). It takes the write lock first: SQLite does not
    // wait for it once the transaction has read something.
    const restore = this.db.transaction(() => {
      const versionData = this.getStashVersion(stashId, version, getStash);
      if (!versionData) return null;
      const stateWritten = this.db
        .prepare(
          `SELECT state_written FROM stash_versions WHERE stash_id = @stashId AND version = @version
           UNION ALL SELECT state_written FROM stashes WHERE id = @stashId AND version = @version`,
        )
        .pluck()
        .get({ stashId, version }) as string | null;
      return this.update(
        stashId,
        {
          name: versionData.name,
          description: versionData.description,
          tags: versionData.tags,
          metadata: versionData.metadata,
          files: versionData.files.map((f) => ({
            filename: f.filename,
            content: f.content,
            language: f.language,
            attachment: f.attachment,
            encoding: f.encoding,
          })),
        },
        createdBy,
        stateWritten,
      );
    });
    return restore.immediate();
  }
}
