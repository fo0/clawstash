import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import { TokenStore } from '../token-store';

/**
 * Characterization tests for TokenStore (Round 1/3 — refs #129).
 *
 * The store was extracted from ClawStashDB. These tests pin the
 * behaviour that 25+ existing call sites in route handlers and
 * the auth middleware depend on:
 *
 * - Token format / prefix
 * - Round-trip validation
 * - Defence against tampered or corrupted scope rows
 * - That the full token never leaks into a list response
 */
function makeDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL UNIQUE,
    token_prefix TEXT NOT NULL,
    scopes TEXT NOT NULL DEFAULT '["read"]',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT
  );`);
  return db;
}

describe('TokenStore', () => {
  let db: Database.Database;
  let store: TokenStore;

  beforeEach(() => {
    db = makeDb();
    store = new TokenStore(db);
  });

  it('createApiToken returns cs_-prefixed hex token', () => {
    const r = store.createApiToken('test', ['read']);
    expect(r.token).toMatch(/^cs_[0-9a-f]{48}$/);
    expect(r.label).toBe('test');
    expect(r.scopes).toEqual(['read']);
    expect(r.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('createApiToken accepts empty label', () => {
    const r = store.createApiToken('', ['read']);
    expect(r.label).toBe('');
  });

  it('validateApiToken accepts the just-issued raw token', () => {
    const { token, id } = store.createApiToken('t', ['write']);
    const v = store.validateApiToken(token);
    expect(v).toEqual({ valid: true, scopes: ['write'], tokenId: id });
  });

  it('validateApiToken rejects tampered token', () => {
    const { token } = store.createApiToken('t', ['read']);
    expect(store.validateApiToken(token + 'x')).toEqual({ valid: false, scopes: [] });
  });

  it('validateApiToken rejects unknown token', () => {
    expect(store.validateApiToken('cs_deadbeef')).toEqual({ valid: false, scopes: [] });
  });

  it('listApiTokens returns prefix-only, never the full token', () => {
    const { token } = store.createApiToken('t', ['read']);
    const list = store.listApiTokens();
    expect(list).toHaveLength(1);
    expect(list[0].tokenPrefix).toBe(token.substring(0, 7));
    // Defence-in-depth: full token never appears in the listing payload
    expect(JSON.stringify(list)).not.toContain(token);
  });

  it('listApiTokens returns rows ordered by created_at DESC', () => {
    // Insert with explicit timestamps to control ordering deterministically
    db.prepare(
      `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at)
                VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('a', 'old', 'h1', 'cs_old', '["read"]', '2020-01-01T00:00:00Z');
    db.prepare(
      `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at)
                VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('b', 'new', 'h2', 'cs_new', '["read"]', '2026-01-01T00:00:00Z');
    const list = store.listApiTokens();
    expect(list.map((t) => t.label)).toEqual(['new', 'old']);
  });

  it('deleteApiToken returns true for known id and false for unknown', () => {
    const { id } = store.createApiToken('t', ['read']);
    expect(store.deleteApiToken(id)).toBe(true);
    expect(store.deleteApiToken(id)).toBe(false);
  });

  it('safeParseScopes filters unknown values from corrupted rows', () => {
    db.prepare(
      `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at)
                VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      'x',
      'corrupt',
      'deadbeef',
      'cs_dead',
      '["read","wat",42,"admin"]',
      '2026-01-01T00:00:00Z',
    );
    const list = store.listApiTokens();
    expect(list[0].scopes).toEqual(['read', 'admin']);
  });

  it('safeParseScopes returns [] for invalid JSON', () => {
    db.prepare(
      `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at)
                VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('y', 'broken', 'beefdead', 'cs_beef', '{not json', '2026-01-01T00:00:00Z');
    const list = store.listApiTokens();
    expect(list[0].scopes).toEqual([]);
  });

  it('safeParseScopes returns [] for non-array JSON', () => {
    db.prepare(
      `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at)
                VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('z', 'object', 'abcdef00', 'cs_obj', '{"read":true}', '2026-01-01T00:00:00Z');
    const list = store.listApiTokens();
    expect(list[0].scopes).toEqual([]);
  });

  it('validateApiToken applies the same scope filter as listApiTokens', () => {
    // Manually insert a token with a known raw value so we can validate it
    // and confirm scope filtering matches list behaviour.
    const raw = 'cs_' + 'a'.repeat(48);
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    db.prepare(
      `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at)
                VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('m', 'mix', hash, raw.substring(0, 7), '["read","bogus","mcp"]', '2026-01-01T00:00:00Z');
    const v = store.validateApiToken(raw);
    expect(v).toEqual({ valid: true, scopes: ['read', 'mcp'], tokenId: 'm' });
  });
});

/**
 * Optional token lifetime (CWE-613, security sweep #819). The rules pinned
 * here: no lifetime = never expires, the expiry is fixed at creation from the
 * server clock, and an expired token answers exactly like an unknown one.
 */
describe('TokenStore expiry', () => {
  const NOW = new Date('2026-12-10T12:00:00.000Z');
  let db: Database.Database;
  let store: TokenStore;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    db = makeDb();
    store = new TokenStore(db);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** A row with a known raw token and an explicit `expires_at`. */
  function insert(id: string, expiresAt: string | null): string {
    const raw = 'cs_' + crypto.createHash('sha256').update(id).digest('hex').substring(0, 48);
    db.prepare(
      `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at, expires_at)
       VALUES (?, ?, ?, ?, '["read"]', '2026-01-01T00:00:00.000Z', ?)`,
    ).run(
      id,
      id,
      crypto.createHash('sha256').update(raw).digest('hex'),
      raw.substring(0, 7),
      expiresAt,
    );
    return raw;
  }

  const UNKNOWN = { valid: false, scopes: [] };

  it('creates a token that never expires when no lifetime is given', () => {
    for (const created of [
      store.createApiToken('a', ['read']),
      store.createApiToken('b', ['read'], null),
      store.createApiToken('c', ['read'], undefined),
    ]) {
      expect(created.expiresAt).toBeNull();
    }
    expect(db.prepare('SELECT expires_at FROM api_tokens').all()).toEqual([
      { expires_at: null },
      { expires_at: null },
      { expires_at: null },
    ]);
  });

  it('fixes the expiry at creation, counted in days from the server clock', () => {
    const created = store.createApiToken('ci', ['read'], 30);
    expect(created.expiresAt).toBe('2027-01-09T12:00:00.000Z');
    expect(db.prepare('SELECT expires_at FROM api_tokens WHERE id = ?').get(created.id)).toEqual({
      expires_at: '2027-01-09T12:00:00.000Z',
    });
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses the lifetime %s instead of issuing a never-expiring token',
    (days) => {
      expect(() => store.createApiToken('x', ['read'], days)).toThrow(RangeError);
      expect(db.prepare('SELECT COUNT(*) AS n FROM api_tokens').get()).toEqual({ n: 0 });
    },
  );

  it('accepts a token until its expiry and rejects it from then on', () => {
    const raw = insert('t', '2026-12-10T12:00:01.000Z');
    expect(store.validateApiToken(raw)).toEqual({ valid: true, scopes: ['read'], tokenId: 't' });

    // The expiry instant itself is already outside the lifetime.
    vi.setSystemTime(new Date('2026-12-10T12:00:01.000Z'));
    expect(store.validateApiToken(raw)).toEqual(UNKNOWN);

    vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'));
    expect(store.validateApiToken(raw)).toEqual(UNKNOWN);
  });

  it('answers an expired token exactly like an unknown one', () => {
    const expired = insert('old', '2026-12-10T11:59:59.999Z');
    expect(store.validateApiToken(expired)).toEqual(store.validateApiToken('cs_' + '0'.repeat(48)));
    expect(store.validateApiToken(expired)).toEqual(UNKNOWN);
  });

  it('never expires a token without an expiry', () => {
    const raw = insert('forever', null);
    vi.setSystemTime(new Date('2126-01-01T00:00:00.000Z'));
    expect(store.validateApiToken(raw).valid).toBe(true);
  });

  it('treats an unreadable expiry as expired, not as "never"', () => {
    for (const [id, value] of [
      ['garbage', 'not a date'],
      ['empty', ''],
    ]) {
      expect(store.validateApiToken(insert(id, value))).toEqual(UNKNOWN);
    }
  });

  it('keeps an expired token in the listing, with its expiry, and does not touch the row', () => {
    const expired = insert('old', '2026-12-01T00:00:00.000Z');
    insert('forever', null);
    store.validateApiToken(expired);
    const byId = Object.fromEntries(store.listApiTokens().map((t) => [t.id, t.expiresAt]));
    expect(byId).toEqual({ old: '2026-12-01T00:00:00.000Z', forever: null });
  });
});
