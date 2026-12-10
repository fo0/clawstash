import type Database from 'better-sqlite3';
import crypto from 'crypto';
import { hashToken } from './_token-hash';

/**
 * Admin session CRUD + validation + expiry cleanup. Extracted from
 * ClawStashDB (Round 1/3 — refs #129) so the password-login session
 * lifecycle has its own focused, testable module. The contract:
 *
 * - Sessions are issued as `csa_` + 48 hex chars (24 random bytes).
 * - `hours = 0` means unlimited (`expires_at` = NULL).
 * - `validateAdminSession()` lazily deletes a session whose `expires_at`
 *   is in the past, then reports `valid: false` for that call.
 * - `cleanExpiredSessions()` is the periodic sweeper called by the DB
 *   singleton's hourly interval.
 * - A session is bound to the admin password it was issued under
 *   (`password_binding`, see `sessionPasswordBinding`): presented under any
 *   other password it is deleted and reported `valid: false`.
 *
 * ClawStashDB keeps its public 4 session methods as one-line delegators
 * to this store.
 */

/**
 * Fixed, app-specific salt of the password derivation below. Not a secret and
 * deliberately not per-install: the derived value never reaches the database
 * (it is only the HMAC message), so the salt's one job is domain separation.
 * Changing it — or the scrypt parameters — invalidates every issued session;
 * bump the `v1` if that is ever intended.
 */
const BINDING_SALT = 'clawstash:session-binding:v1';

/**
 * scrypt of the admin password, memoised per process. Every authenticated
 * admin request needs it and scrypt takes tens of milliseconds by design, so
 * it is computed once per password value. Only the configured
 * `ADMIN_PASSWORD` ever gets here (a login attempt is compared before a
 * session is created), so the cache holds one entry in practice; the cap is
 * there so a password changed many times in a long-lived process cannot grow it.
 */
const DERIVED_PASSWORD_CACHE_MAX = 8;
const derivedPasswords = new Map<string, Buffer>();

function derivePassword(password: string): Buffer {
  let derived = derivedPasswords.get(password);
  if (!derived) {
    derived = crypto.scryptSync(password, BINDING_SALT, 32);
    if (derivedPasswords.size >= DERIVED_PASSWORD_CACHE_MAX) derivedPasswords.clear();
    derivedPasswords.set(password, derived);
  }
  return derived;
}

/**
 * Tie a session to the admin password in force when it was issued, so that
 * rotating `ADMIN_PASSWORD` ends every session issued before it (CWE-613,
 * security sweep #819). Without the binding a session outlived the password:
 * the rows sit in SQLite, so neither a restart nor the new password touched
 * them — an unlimited session (`ADMIN_SESSION_HOURS=0`) stayed valid forever.
 *
 * HMAC-SHA256, **keyed by the raw session token**, over an scrypt derivation
 * of the password (`derivePassword`). Two layers on purpose:
 *
 * - The token key: the database only ever holds the token's hash, so the
 *   stored value cannot be tested against password guesses from a database
 *   copy alone — unlike a plain or salted password fingerprint, which would
 *   put a verifier of the admin password at rest for the first time.
 * - scrypt: whoever holds a database copy AND a raw session token can test
 *   guesses, and then each one costs a full scrypt instead of one SHA-256.
 *
 * It needs no shared state: each process checks against the password it runs
 * with.
 */
export function sessionPasswordBinding(rawToken: string, password: string): string {
  return crypto.createHmac('sha256', rawToken).update(derivePassword(password)).digest('hex');
}

function bindingMatches(stored: string, expected: string): boolean {
  const a = Buffer.from(stored);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class SessionStore {
  constructor(private readonly db: Database.Database) {}

  createAdminSession(hours: number, password: string): { token: string; expiresAt: string | null } {
    const id = crypto.randomUUID();
    const now = new Date();
    const rawToken = `csa_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = hashToken(rawToken);
    let expiresAt: string | null = null;
    if (hours > 0) {
      expiresAt = new Date(now.getTime() + hours * 60 * 60 * 1000).toISOString();
    }

    this.db
      .prepare(
        `
      INSERT INTO admin_sessions (id, token_hash, created_at, expires_at, password_binding)
      VALUES (?, ?, ?, ?, ?)
    `,
      )
      .run(id, tokenHash, now.toISOString(), expiresAt, sessionPasswordBinding(rawToken, password));

    return { token: rawToken, expiresAt };
  }

  validateAdminSession(
    token: string,
    password: string,
  ): { valid: boolean; expiresAt?: string | null } {
    const tokenHash = hashToken(token);
    // Wrap SELECT + lazy DELETE in a single transaction so two concurrent
    // validations of an expired token cannot interleave (e.g. SELECT, SELECT,
    // DELETE, DELETE — the second DELETE is harmless but the lack of a
    // transaction means readers and the cleanup are not isolated).
    return this.db.transaction((): { valid: boolean; expiresAt?: string | null } => {
      const row = this.db
        .prepare('SELECT expires_at, password_binding FROM admin_sessions WHERE token_hash = ?')
        .get(tokenHash) as { expires_at: string | null; password_binding: string } | undefined;
      if (!row) return { valid: false };
      // Issued under another admin password — or before sessions were bound
      // at all (empty binding, rows older than migration 13). Deleted rather
      // than left to expire: an unlimited session never would, and a row that
      // stayed would come back to life if the old password were ever set again.
      if (!bindingMatches(row.password_binding, sessionPasswordBinding(token, password))) {
        this.db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
        return { valid: false };
      }
      if (row.expires_at && row.expires_at < new Date().toISOString()) {
        // Expired - clean up
        this.db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
        return { valid: false };
      }
      return { valid: true, expiresAt: row.expires_at };
    })();
  }

  deleteAdminSession(token: string): boolean {
    const tokenHash = hashToken(token);
    const result = this.db
      .prepare('DELETE FROM admin_sessions WHERE token_hash = ?')
      .run(tokenHash);
    return result.changes > 0;
  }

  cleanExpiredSessions(): number {
    const now = new Date().toISOString();
    // Unbound rows predate migration 13 and can never validate again; without
    // this an unlimited one (NULL expiry) would sit in the table for good.
    const result = this.db
      .prepare(
        `DELETE FROM admin_sessions
         WHERE (expires_at IS NOT NULL AND expires_at < ?) OR password_binding = ''`,
      )
      .run(now);
    return result.changes;
  }
}
