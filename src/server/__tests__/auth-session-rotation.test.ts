import { describe, it, expect, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { ClawStashDB } from '../db';
import { INITIAL_SCHEMA_SQL } from '../db-schema';
import { MIGRATIONS, applyPendingMigrations } from '../db-migrations';
import { ADMIN_PASSWORD, validateAuth } from '../auth';
import { hashToken } from '../stores/_token-hash';
import { SessionStore } from '../stores/session-store';

/**
 * Admin sessions end with the password they were issued under (CWE-613,
 * security sweep #819), checked on the path every request takes:
 * `validateAuth` -> `ClawStashDB.validateAdminSession` with the
 * `ADMIN_PASSWORD` of the moment. The store-level rules are pinned in
 * `stores/__tests__/session-store.test.ts`.
 */

afterEach(() => {
  vi.unstubAllEnvs();
});

function inner(db: ClawStashDB): Database.Database {
  return (db as unknown as { db: Database.Database }).db;
}

/** What the login route does after the password check. */
function login(db: ClawStashDB, hours = 24): string {
  return db.createAdminSession(hours, ADMIN_PASSWORD()).token;
}

describe('admin session vs. ADMIN_PASSWORD rotation', () => {
  it('authenticates a session under the password it was issued with', () => {
    vi.stubEnv('ADMIN_PASSWORD', 'first');
    const db = new ClawStashDB(':memory:');
    const auth = validateAuth(db, login(db));
    expect(auth).toMatchObject({ authenticated: true, source: 'admin_session' });
    expect(auth.scopes).toEqual(['read', 'write', 'admin', 'mcp']);
  });

  it('rejects every earlier session after a rotation, unlimited ones included', () => {
    vi.stubEnv('ADMIN_PASSWORD', 'first');
    const db = new ClawStashDB(':memory:');
    const day = login(db, 24);
    const unlimited = login(db, 0);

    vi.stubEnv('ADMIN_PASSWORD', 'second');
    for (const token of [day, unlimited]) {
      expect(validateAuth(db, token)).toEqual({
        authenticated: false,
        source: 'admin_session',
        scopes: [],
      });
    }
    // A fresh login under the new password works as before.
    expect(validateAuth(db, login(db)).authenticated).toBe(true);
  });

  it('leaves API tokens untouched by a rotation', () => {
    vi.stubEnv('ADMIN_PASSWORD', 'first');
    const db = new ClawStashDB(':memory:');
    // The row is written directly, with a fixed token: a `createApiToken()`
    // result passed on to `validateAuth` reads to CodeQL as a password
    // reaching the SHA-256 in `hashToken` (js/insufficient-password-hash goes
    // by the name) and was reported against this PR. `cs_` tokens are 192
    // random bits, for which a fast hash is the right one.
    const token = 'cs_' + 'cd'.repeat(24);
    inner(db)
      .prepare(
        `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes) VALUES ('t1', 'ci', ?, ?, '["read"]')`,
      )
      .run(hashToken(token), token.substring(0, 7));
    expect(validateAuth(db, token)).toMatchObject({ authenticated: true, source: 'api_token' });

    vi.stubEnv('ADMIN_PASSWORD', 'second');
    expect(validateAuth(db, token)).toMatchObject({
      authenticated: true,
      source: 'api_token',
      scopes: ['read'],
    });
  });
});

describe('migration 13 (admin session password binding)', () => {
  it('adds the column and leaves existing sessions unbound, so they stop validating', () => {
    const raw = new Database(':memory:');
    raw.exec(INITIAL_SCHEMA_SQL);
    // Bring the schema to the state right before migration 13.
    raw.exec(
      `CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    );
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const m of MIGRATIONS.filter((x) => x.version < 13)) {
      m.up(raw);
      raw
        .prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
        .run(m.version, m.name);
    }
    const legacy = 'csa_' + 'ab'.repeat(24);
    raw
      .prepare(
        `INSERT INTO admin_sessions (id, token_hash, created_at, expires_at) VALUES ('s1', ?, '2026-01-01T00:00:00.000Z', NULL)`,
      )
      .run(hashToken(legacy));

    // Migration 13 and every later one are still pending at this point.
    expect(applyPendingMigrations(raw)).toBe(MIGRATIONS.filter((x) => x.version >= 13).length);
    // Idempotent: a second run finds nothing to do.
    expect(applyPendingMigrations(raw)).toBe(0);
    errSpy.mockRestore();

    // Additive: the row is still there, with the empty default.
    expect(raw.prepare('SELECT id, password_binding FROM admin_sessions').all()).toEqual([
      { id: 's1', password_binding: '' },
    ]);
    // ...and no password brings it back: one sign-in after the upgrade.
    const store = new SessionStore(raw);
    expect(store.validateAdminSession(legacy, 'whatever it was').valid).toBe(false);
    expect(store.validateAdminSession(legacy, '').valid).toBe(false);
  });

  it('gives a fresh database the column through the same migration', () => {
    const db = new ClawStashDB(':memory:');
    const columns = inner(db).prepare('PRAGMA table_info(admin_sessions)').all() as {
      name: string;
      notnull: number;
      dflt_value: string | null;
    }[];
    expect(columns.find((c) => c.name === 'password_binding')).toMatchObject({
      notnull: 1,
      dflt_value: "''",
    });
  });
});
