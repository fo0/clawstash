import { describe, it, expect, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import { SessionStore, sessionPasswordBinding } from '../session-store';

/**
 * Characterization tests for SessionStore (Round 1/3 — refs #129).
 *
 * The store was extracted from ClawStashDB. These tests pin the
 * behaviour the password-login flow and the singleton's hourly
 * cleanup interval depend on:
 *
 * - Token format
 * - hours = 0 -> unlimited (NULL expires_at)
 * - Lazy delete on validate when expiry is in the past
 * - cleanExpiredSessions only removes rows with expires_at IN past
 * - A session ends when the admin password it was issued under changes
 */
const PW = 'correct horse';

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE admin_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT,
    password_binding TEXT NOT NULL DEFAULT ''
  );`);
  return db;
}

describe('SessionStore', () => {
  let db: Database.Database;
  let store: SessionStore;

  beforeEach(() => {
    db = makeDb();
    store = new SessionStore(db);
  });

  it('createAdminSession returns csa_-prefixed hex token', () => {
    const r = store.createAdminSession(24, PW);
    expect(r.token).toMatch(/^csa_[0-9a-f]{48}$/);
    expect(r.expiresAt).toBeTruthy();
  });

  it('hours=0 yields unlimited (null expiresAt)', () => {
    const r = store.createAdminSession(0, PW);
    expect(r.expiresAt).toBeNull();
    // Persisted as NULL, not the string "null"
    const row = db.prepare('SELECT expires_at FROM admin_sessions').get() as {
      expires_at: string | null;
    };
    expect(row.expires_at).toBeNull();
  });

  it('createAdminSession with positive hours sets expiry roughly hours into future', () => {
    const before = Date.now();
    const r = store.createAdminSession(2, PW);
    const after = Date.now();
    expect(r.expiresAt).not.toBeNull();
    const expiry = new Date(r.expiresAt as string).getTime();
    // Allow a 5-second window for clock jitter
    expect(expiry).toBeGreaterThanOrEqual(before + 2 * 60 * 60 * 1000 - 5000);
    expect(expiry).toBeLessThanOrEqual(after + 2 * 60 * 60 * 1000 + 5000);
  });

  it('validateAdminSession round-trips a fresh session', () => {
    const { token } = store.createAdminSession(1, PW);
    const v = store.validateAdminSession(token, PW);
    expect(v.valid).toBe(true);
  });

  it('validateAdminSession rejects unknown token', () => {
    expect(store.validateAdminSession('csa_deadbeef', PW).valid).toBe(false);
  });

  it('validateAdminSession deletes and rejects expired sessions', () => {
    const { token } = store.createAdminSession(24, PW);
    // Force expiry into the past
    db.prepare('UPDATE admin_sessions SET expires_at = ?').run('2020-01-01T00:00:00.000Z');
    expect(store.validateAdminSession(token, PW).valid).toBe(false);
    // Side effect: row was deleted by the validator (lazy cleanup)
    const count = db.prepare('SELECT COUNT(*) AS c FROM admin_sessions').get() as { c: number };
    expect(count.c).toBe(0);
  });

  it('validateAdminSession does NOT delete unlimited (NULL expiry) sessions', () => {
    const { token } = store.createAdminSession(0, PW);
    expect(store.validateAdminSession(token, PW).valid).toBe(true);
    const count = db.prepare('SELECT COUNT(*) AS c FROM admin_sessions').get() as { c: number };
    expect(count.c).toBe(1);
  });

  it('deleteAdminSession returns true for known token, false for unknown', () => {
    const { token } = store.createAdminSession(24, PW);
    expect(store.deleteAdminSession(token)).toBe(true);
    expect(store.deleteAdminSession(token)).toBe(false);
  });

  it('cleanExpiredSessions removes only past-expired rows', () => {
    const { token: a } = store.createAdminSession(24, PW);
    const { token: b } = store.createAdminSession(0, PW); // unlimited

    // Force a's expiry into the past, leave b alone (NULL)
    db.prepare('UPDATE admin_sessions SET expires_at = ? WHERE expires_at IS NOT NULL').run(
      '2020-01-01T00:00:00.000Z',
    );

    expect(store.cleanExpiredSessions()).toBe(1);
    expect(store.validateAdminSession(b, PW).valid).toBe(true);
    expect(store.validateAdminSession(a, PW).valid).toBe(false);
  });

  it('cleanExpiredSessions returns 0 when no sessions are expired', () => {
    store.createAdminSession(24, PW);
    store.createAdminSession(0, PW);
    expect(store.cleanExpiredSessions()).toBe(0);
  });

  // --- Password binding (CWE-613, security sweep #819) ---

  function sessionCount(): number {
    return (db.prepare('SELECT COUNT(*) AS c FROM admin_sessions').get() as { c: number }).c;
  }

  it('rejects and deletes a session once the admin password has changed', () => {
    const { token } = store.createAdminSession(24, PW);
    expect(store.validateAdminSession(token, 'rotated').valid).toBe(false);
    expect(sessionCount()).toBe(0);
  });

  it('ends an unlimited session on a password change as well', () => {
    // The case that mattered most: NULL expiry meant "valid forever".
    const { token } = store.createAdminSession(0, PW);
    expect(store.validateAdminSession(token, 'rotated').valid).toBe(false);
    expect(sessionCount()).toBe(0);
  });

  it('does not revive a rejected session when the old password returns', () => {
    const { token } = store.createAdminSession(0, PW);
    expect(store.validateAdminSession(token, 'rotated').valid).toBe(false);
    expect(store.validateAdminSession(token, PW).valid).toBe(false);
  });

  it('keeps sessions issued under the new password and leaves other rows alone', () => {
    const { token: before } = store.createAdminSession(24, PW);
    const { token: after } = store.createAdminSession(24, 'rotated');
    expect(store.validateAdminSession(after, 'rotated').valid).toBe(true);
    // Validating one token never touches another session's row.
    expect(sessionCount()).toBe(2);
    expect(store.validateAdminSession(before, 'rotated').valid).toBe(false);
    expect(store.validateAdminSession(after, 'rotated').valid).toBe(true);
    expect(sessionCount()).toBe(1);
  });

  it('treats a password that differs only in case or whitespace as changed', () => {
    const { token } = store.createAdminSession(24, PW);
    expect(store.validateAdminSession(token, `${PW} `).valid).toBe(false);
    const { token: again } = store.createAdminSession(24, PW);
    expect(store.validateAdminSession(again, PW.toUpperCase()).valid).toBe(false);
  });

  it('rejects and deletes an unbound session from before the migration', () => {
    const { token } = store.createAdminSession(0, PW);
    db.prepare("UPDATE admin_sessions SET password_binding = ''").run();
    expect(store.validateAdminSession(token, PW).valid).toBe(false);
    // Not even an empty password matches the empty binding.
    const { token: other } = store.createAdminSession(0, PW);
    db.prepare("UPDATE admin_sessions SET password_binding = ''").run();
    expect(store.validateAdminSession(other, '').valid).toBe(false);
    expect(sessionCount()).toBe(0);
  });

  it('cleanExpiredSessions sweeps unbound sessions, including unlimited ones', () => {
    store.createAdminSession(0, PW);
    db.prepare("UPDATE admin_sessions SET password_binding = ''").run();
    const { token: bound } = store.createAdminSession(0, PW);
    expect(store.cleanExpiredSessions()).toBe(1);
    expect(store.validateAdminSession(bound, PW).valid).toBe(true);
  });

  it('stores a binding that is keyed by the raw token, not a password fingerprint', () => {
    const { token: a } = store.createAdminSession(24, PW);
    const { token: b } = store.createAdminSession(24, PW);
    const rows = db.prepare('SELECT password_binding FROM admin_sessions').all() as {
      password_binding: string;
    }[];
    const bindings = rows.map((r) => r.password_binding).sort();
    // Same password, two sessions, two different values — nothing in the
    // table is comparable across rows or testable without the raw token.
    expect(bindings).toEqual([sessionPasswordBinding(a, PW), sessionPasswordBinding(b, PW)].sort());
    expect(bindings[0]).not.toBe(bindings[1]);
    expect(bindings[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('binds to an scrypt derivation of the password, never to the password itself', () => {
    const token = 'csa_' + '12'.repeat(24);
    const hmac = (message: string | Buffer) =>
      crypto.createHmac('sha256', token).update(message).digest('hex');
    const derived = crypto.scryptSync(PW, 'clawstash:session-binding:v1', 32);
    // Known answer: pins salt, key length and the default scrypt cost. Any
    // change to them signs every admin out — that must be a decision.
    expect(sessionPasswordBinding(token, PW)).toBe(hmac(derived));
    // A fast hash straight over the password is what CodeQL flagged
    // (js/insufficient-password-hash): one SHA-256 per guess.
    expect(sessionPasswordBinding(token, PW)).not.toBe(hmac(PW));
  });

  it('derives each password once per process, not once per request', () => {
    const password = `memo-${crypto.randomUUID()}`;
    const scrypt = vi.spyOn(crypto, 'scryptSync');
    try {
      const { token } = store.createAdminSession(24, password);
      for (let i = 0; i < 5; i++) {
        expect(store.validateAdminSession(token, password).valid).toBe(true);
      }
      expect(scrypt.mock.calls.filter(([pw]) => pw === password)).toHaveLength(1);
    } finally {
      scrypt.mockRestore();
    }
  });

  it('keeps working past the derivation cache cap', () => {
    const { token } = store.createAdminSession(0, PW);
    // More distinct passwords than the cache holds: the entry for PW is
    // evicted along the way and simply derived again.
    for (let i = 0; i < 10; i++) sessionPasswordBinding(token, `other-${i}`);
    expect(store.validateAdminSession(token, PW).valid).toBe(true);
  });
});
