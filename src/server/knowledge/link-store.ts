import type Database from 'better-sqlite3';
import type { LinkInput, LinkKind, StashLink } from '../../knowledge-types';

export const LINK_KINDS = ['part_of', 'see', 'replaces'] as const satisfies readonly LinkKind[];
/** Most links one stash may have. */
export const MAX_LINKS = 20;

/** Links that cannot be stored. The message is written for the caller. */
export class LinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LinkError';
  }
}

/** By name, not `instanceof`, for the reason given at `isAmbiguousStashIdError`. */
export function isLinkError(err: unknown): err is LinkError {
  return err instanceof Error && err.name === 'LinkError';
}

/**
 * Links an agent sets from one stash to others (`stash_links`). A stash has one
 * link per target, and writing replaces its whole set, like tags. Links are not
 * versioned; they go with either stash (`ON DELETE CASCADE`).
 */
export class LinkStore {
  constructor(
    private readonly db: Database.Database,
    /** Full ID behind a full or short one; `null` when unknown, throws when ambiguous. */
    private readonly resolve: (idOrPrefix: string) => string | null,
  ) {}

  /** The links this stash has to others, oldest first. */
  of(id: string): StashLink[] {
    return this.db
      .prepare(
        `SELECT l.target_id AS "to", l.kind AS "as", s.name AS name
         FROM stash_links l JOIN stashes s ON s.id = l.target_id
         WHERE l.stash_id = ? ORDER BY l.created_at, l.target_id`,
      )
      .all(id) as StashLink[];
  }

  /**
   * Replaces the links of a stash. False when they are what is stored already.
   * A link that stays keeps its date and author. Throws `LinkError` and stores
   * nothing when a target does not fit.
   */
  set(id: string, links: LinkInput[], by: string): boolean {
    const next = this.resolveTargets(id, links);
    const current = new Map(this.of(id).map((link) => [link.to, link.as]));
    const gone = [...current.keys()].filter((target) => !next.has(target));
    const written = [...next].filter(([target, kind]) => current.get(target) !== kind);
    if (gone.length === 0 && written.length === 0) return false;

    const remove = this.db.prepare('DELETE FROM stash_links WHERE stash_id = ? AND target_id = ?');
    const write = this.db.prepare(
      `INSERT INTO stash_links (stash_id, target_id, kind, created_by, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (stash_id, target_id) DO UPDATE SET
         kind = excluded.kind, created_by = excluded.created_by, created_at = excluded.created_at`,
    );
    for (const [target, kind] of written) {
      if (kind === 'replaces') this.refuseCircle(id, target);
    }
    const now = new Date().toISOString();
    this.db.transaction(() => {
      for (const target of gone) remove.run(id, target);
      for (const [target, kind] of written) write.run(id, target, kind, by, now);
    })();
    return true;
  }

  /** Those of `ids` that another stash replaces. */
  ended(ids: readonly string[]): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT target_id FROM stash_links
         WHERE kind = 'replaces' AND target_id IN (SELECT value FROM json_each(?))`,
      )
      .pluck()
      .all(JSON.stringify(ids)) as string[];
    return new Set(rows);
  }

  /**
   * Stashes that replace each other would all count as ended. `target` may do so
   * itself or through others (A replaces B, B replaces C, C replaces A).
   */
  private refuseCircle(id: string, target: string): void {
    const name = this.db
      .prepare(
        `WITH RECURSIVE replaced(id) AS (
           SELECT @target
           UNION
           SELECT l.target_id FROM stash_links l JOIN replaced r ON l.stash_id = r.id
           WHERE l.kind = 'replaces'
         )
         SELECT name FROM stashes WHERE id = @target AND @id IN (SELECT id FROM replaced)`,
      )
      .pluck()
      .get({ id, target }) as string | undefined;
    if (name === undefined) return;
    throw new LinkError(
      `"${name}" (${target}) already replaces this stash, directly or through others, so this one cannot replace it. Remove that link first.`,
    );
  }

  /** Target to kind, with full IDs. */
  private resolveTargets(id: string, links: LinkInput[]): Map<string, LinkKind> {
    const targets = new Map<string, LinkKind>();
    for (const link of links) {
      const target = this.resolveTarget(link.to);
      if (target === id) throw new LinkError(`A stash cannot link to itself ("${link.to}").`);
      const kind = targets.get(target);
      if (kind !== undefined && kind !== link.as) {
        throw new LinkError(`Two links to the same stash ("${link.to}"): keep one of them.`);
      }
      targets.set(target, link.as);
    }
    return targets;
  }

  private resolveTarget(idOrPrefix: string): string {
    let target: string | null;
    try {
      target = this.resolve(idOrPrefix);
    } catch (err) {
      if (err instanceof Error && err.name === 'AmbiguousStashIdError') {
        throw new LinkError(err.message);
      }
      throw err;
    }
    if (target === null) throw new LinkError(`Link target "${idOrPrefix}" not found.`);
    return target;
  }
}
