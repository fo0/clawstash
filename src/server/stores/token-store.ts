import type Database from 'better-sqlite3';
import crypto from 'crypto';
import type { TokenScope, ApiTokenListItem, CreatedApiToken } from '../db-types';
import { hashToken } from './_token-hash';

// Defensive parser for `api_tokens.scopes` rows. Corruption of this column
// (manual SQL edit, partial migration, etc.) must not 500 out the token
// listing or auth check — the token simply ends up with an empty (or
// partially-valid) scope set and falls back to "no access". Mirrors the
// pattern of ClawStashDB.safeParseTags / safeParseMetadata.
const VALID_SCOPES: readonly TokenScope[] = ['read', 'write', 'admin', 'mcp'];

function safeParseScopes(raw: unknown): TokenScope[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is TokenScope =>
        typeof s === 'string' && (VALID_SCOPES as readonly string[]).includes(s),
    );
  } catch {
    return [];
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a stored `expires_at` lies in the past. NULL is "never expires" —
 * the state of every token issued before migration 14 and of every token
 * created without a lifetime. A value that does not parse as a date counts as
 * expired: like a corrupted `scopes` row, a damaged expiry must end in "no
 * access", never in a token that outlives the lifetime it was issued with.
 */
function isExpired(expiresAt: string | null, nowMs: number): boolean {
  if (expiresAt === null) return false;
  const at = Date.parse(expiresAt);
  return !Number.isFinite(at) || at <= nowMs;
}

/**
 * API token CRUD + validation. Extracted from ClawStashDB (Round 1/3 —
 * refs #129) so the auth-facing surface has its own focused, testable
 * module:
 *
 * - Tokens are issued as `cs_` + 48 hex chars (24 random bytes).
 * - Only the SHA-256 hash + a 7-char display prefix are stored.
 * - `validateApiToken(raw)` succeeds iff the SHA-256 of the raw value
 *   matches a row that has not expired, returning the (defensively parsed)
 *   scope list.
 * - A token may carry a lifetime (`expires_at`, security sweep #819). It is
 *   optional and fixed at creation; without one the token never expires. An
 *   expired token answers exactly like an unknown one. The row is kept — the
 *   listing shows it as expired until an admin deletes it — and validation
 *   stays a pure read.
 *
 * ClawStashDB keeps its public 4 token methods as one-line delegators
 * to this store, so the 25+ existing call sites do not change.
 */
export class TokenStore {
  constructor(private readonly db: Database.Database) {}

  /**
   * @param expiresInDays lifetime from now, in days; `null` / omitted = the
   *   token never expires. The request boundary validates the range
   *   (`CreateTokenSchema`); a value that is not a positive finite number is
   *   refused here as well, so no caller can end up with a never-expiring
   *   token by passing `0`, a negative number or `NaN`.
   */
  createApiToken(
    label: string,
    scopes: TokenScope[],
    expiresInDays?: number | null,
  ): CreatedApiToken {
    const id = crypto.randomUUID();
    const now = new Date();
    let expiresAt: string | null = null;
    if (expiresInDays !== undefined && expiresInDays !== null) {
      if (!Number.isFinite(expiresInDays) || expiresInDays <= 0) {
        throw new RangeError('expiresInDays must be a positive number');
      }
      expiresAt = new Date(now.getTime() + expiresInDays * DAY_MS).toISOString();
    }
    const rawToken = `cs_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = hashToken(rawToken);
    const tokenPrefix = rawToken.substring(0, 7);

    this.db
      .prepare(
        `
      INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        id,
        label || '',
        tokenHash,
        tokenPrefix,
        JSON.stringify(scopes),
        now.toISOString(),
        expiresAt,
      );

    return { id, token: rawToken, label: label || '', scopes, expiresAt };
  }

  listApiTokens(): ApiTokenListItem[] {
    // Explicit column list: the listing never returns `token_hash`, so it is
    // not read out of the table either (no `SELECT *` on the credentials table).
    const rows = this.db
      .prepare(
        'SELECT id, label, token_prefix, scopes, created_at, expires_at FROM api_tokens ORDER BY created_at DESC',
      )
      .all() as {
      id: string;
      label: string;
      token_prefix: string;
      scopes: string;
      created_at: string;
      expires_at: string | null;
    }[];
    return rows.map((row) => ({
      id: row.id,
      label: row.label,
      tokenPrefix: row.token_prefix,
      scopes: safeParseScopes(row.scopes),
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    }));
  }

  deleteApiToken(id: string): boolean {
    const result = this.db.prepare('DELETE FROM api_tokens WHERE id = ?').run(id);
    return result.changes > 0;
  }

  /** What the owner called a token; `''` without a label or without the token. */
  labelOf(id: string): string {
    const label = this.db.prepare('SELECT label FROM api_tokens WHERE id = ?').pluck().get(id);
    return (label as string | undefined) ?? '';
  }

  validateApiToken(token: string): { valid: boolean; scopes: TokenScope[]; tokenId?: string } {
    const tokenHash = hashToken(token);
    const row = this.db
      .prepare('SELECT id, scopes, expires_at FROM api_tokens WHERE token_hash = ?')
      .get(tokenHash) as { id: string; scopes: string; expires_at: string | null } | undefined;
    // Expired answers exactly like unknown: every caller (REST scope checks,
    // `/mcp`, `/api/tokens/validate`, `/api/admin/session`) goes through this
    // one result, so none of them can tell an expired token from a deleted one.
    if (!row || isExpired(row.expires_at, Date.now())) return { valid: false, scopes: [] };
    return { valid: true, scopes: safeParseScopes(row.scopes), tokenId: row.id };
  }
}
