import { describe, it, expect, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { ClawStashDB } from '../db';
import { INITIAL_SCHEMA_SQL } from '../db-schema';
import { MIGRATIONS, applyPendingMigrations } from '../db-migrations';
import { validateAuth } from '../auth';
import { hashToken } from '../stores/_token-hash';
import { TokenStore } from '../stores/token-store';

/**
 * Optional API token lifetime (CWE-613, security sweep #819): migration 14 on
 * a database from before it, and the expiry on the path every request takes —
 * `validateAuth` -> `ClawStashDB.validateApiToken`. The store-level rules are
 * pinned in `stores/__tests__/token-store.test.ts`, the route handlers in
 * `app/api/__tests__/token-expiry-routes.test.ts`.
 */

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function inner(db: ClawStashDB): Database.Database {
  return (db as unknown as { db: Database.Database }).db;
}

// Fixed token, written directly: see the CodeQL note in
// `auth-session-rotation.test.ts`.
const TOKEN = 'cs_' + 'ef'.repeat(24);

describe('migration 14 (API token expiry)', () => {
  it('adds a nullable column and leaves existing tokens non-expiring', () => {
    const raw = new Database(':memory:');
    raw.exec(INITIAL_SCHEMA_SQL);
    // Bring the schema to the state right before migration 14.
    raw.exec(
      `CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    );
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const m of MIGRATIONS.filter((x) => x.version < 14)) {
      m.up(raw);
      raw
        .prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
        .run(m.version, m.name);
    }
    const columnsBefore = raw.prepare('PRAGMA table_info(api_tokens)').all() as { name: string }[];
    expect(columnsBefore.map((c) => c.name)).not.toContain('expires_at');
    raw
      .prepare(
        `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at)
         VALUES ('legacy', 'issued before the upgrade', ?, ?, '["read","mcp"]', '2025-01-01T00:00:00.000Z')`,
      )
      .run(hashToken(TOKEN), TOKEN.substring(0, 7));

    // Migration 14 and every later one are still pending at this point.
    expect(applyPendingMigrations(raw)).toBe(MIGRATIONS.filter((x) => x.version >= 14).length);
    // Idempotent: a second run finds nothing to do.
    expect(applyPendingMigrations(raw)).toBe(0);
    errSpy.mockRestore();

    // Additive: the row is untouched and carries no expiry.
    expect(raw.prepare('SELECT id, label, scopes, expires_at FROM api_tokens').all()).toEqual([
      {
        id: 'legacy',
        label: 'issued before the upgrade',
        scopes: '["read","mcp"]',
        expires_at: null,
      },
    ]);
    // ...so the token keeps working, however far in the future.
    const store = new TokenStore(raw);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2126-01-01T00:00:00.000Z'));
    expect(store.validateApiToken(TOKEN)).toEqual({
      valid: true,
      scopes: ['read', 'mcp'],
      tokenId: 'legacy',
    });
    expect(store.listApiTokens()[0].expiresAt).toBeNull();
  });

  it('does not fail when the column is already there', () => {
    const raw = new Database(':memory:');
    raw.exec(INITIAL_SCHEMA_SQL);
    raw.exec('ALTER TABLE api_tokens ADD COLUMN expires_at TEXT');
    const migration = MIGRATIONS.find((m) => m.version === 14);
    expect(migration?.name).toBe('add_api_tokens_expires_at');
    expect(() => migration?.up(raw)).not.toThrow();
  });

  it('gives a fresh database the column through the same migration', () => {
    const db = new ClawStashDB(':memory:');
    const columns = inner(db).prepare('PRAGMA table_info(api_tokens)').all() as {
      name: string;
      notnull: number;
      dflt_value: string | null;
    }[];
    expect(columns.find((c) => c.name === 'expires_at')).toMatchObject({
      notnull: 0,
      dflt_value: null,
    });
  });
});

describe('validateAuth vs. API token expiry', () => {
  function dbWithToken(expiresAt: string | null): ClawStashDB {
    const db = new ClawStashDB(':memory:');
    inner(db)
      .prepare(
        `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, expires_at)
         VALUES ('t1', 'ci', ?, ?, '["read","write"]', ?)`,
      )
      .run(hashToken(TOKEN), TOKEN.substring(0, 7), expiresAt);
    return db;
  }

  const REJECTED = { authenticated: false, source: 'api_token', scopes: [] };

  it('authenticates a token inside its lifetime and rejects it afterwards', () => {
    vi.stubEnv('ADMIN_PASSWORD', 'secret');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z'));
    const db = dbWithToken('2026-12-17T12:00:00.000Z');

    expect(validateAuth(db, TOKEN)).toEqual({
      authenticated: true,
      source: 'api_token',
      scopes: ['read', 'write'],
      tokenId: 't1',
    });

    vi.setSystemTime(new Date('2026-12-17T12:00:00.000Z'));
    expect(validateAuth(db, TOKEN)).toEqual(REJECTED);
  });

  it('gives an expired token the result of a token that does not exist', () => {
    vi.stubEnv('ADMIN_PASSWORD', 'secret');
    const db = dbWithToken('2020-01-01T00:00:00.000Z');
    const unknown = validateAuth(db, 'cs_' + '00'.repeat(24));
    expect(validateAuth(db, TOKEN)).toEqual(unknown);
    expect(unknown).toEqual(REJECTED);
  });

  it('keeps a token without an expiry valid', () => {
    vi.stubEnv('ADMIN_PASSWORD', 'secret');
    const db = dbWithToken(null);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2126-01-01T00:00:00.000Z'));
    expect(validateAuth(db, TOKEN).authenticated).toBe(true);
  });
});
