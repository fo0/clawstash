import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { NextRequest } from 'next/server';
import { getDb } from '@/server/singleton';
import { hashToken } from '@/server/stores/_token-hash';
import { MAX_TOKEN_EXPIRY_DAYS } from '@/server/validation';
import { getOpenApiSpec } from '@/server/openapi';
import { GET as listTokens, POST as createToken } from '@/app/api/tokens/route';
import { POST as validateToken } from '@/app/api/tokens/validate/route';
import { GET as adminSession } from '@/app/api/admin/session/route';
import { GET as listStashes } from '@/app/api/stashes/route';
import { POST as mcp } from '@/app/mcp/route';

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});

vi.stubEnv('ADMIN_PASSWORD', 'correct horse battery staple');
vi.stubEnv('TRUST_PROXY', '');

/**
 * Optional API token lifetime (CWE-613, security sweep #819), end to end
 * through the route handlers: a token can be created with or without an
 * expiry, the listing reports it, and once it has passed the token is turned
 * away on every authenticating path — REST, `/api/tokens/validate`,
 * `/api/admin/session` and `/mcp` — with the very response an unknown token
 * gets. Store-level rules: `stores/__tests__/token-store.test.ts`.
 */

const NOW = new Date('2026-12-10T12:00:00.000Z');
const BASE = 'http://localhost:3000';

// Fixed tokens written straight into the table (not `createApiToken()`
// results): see the CodeQL note in `server/__tests__/auth-session-rotation.test.ts`.
const ADMIN = 'cs_' + 'ad'.repeat(24);
const EXPIRING = 'cs_' + 'e1'.repeat(24);
const UNKNOWN = 'cs_' + '00'.repeat(24);
const EXPIRES_AT = '2026-12-11T12:00:00.000Z';

function inner(): Database.Database {
  return (getDb() as unknown as { db: Database.Database }).db;
}

function insertToken(id: string, raw: string, scopes: string[], expiresAt: string | null) {
  inner()
    .prepare(
      `INSERT INTO api_tokens (id, label, token_hash, token_prefix, scopes, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      id,
      hashToken(raw),
      raw.substring(0, 7),
      JSON.stringify(scopes),
      NOW.toISOString(),
      expiresAt,
    );
}

function request(path: string, token: string, init: { method?: string; body?: unknown } = {}) {
  return new NextRequest(`${BASE}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

const mcpCall = (token: string) =>
  mcp(
    request('/mcp', token, {
      method: 'POST',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    }),
  );

/** Status, challenge header and body: everything a client can tell responses apart by. */
async function shape(res: Response) {
  return {
    status: res.status,
    challenge: res.headers.get('www-authenticate'),
    body: await res.json(),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  inner().exec('DELETE FROM api_tokens');
  insertToken('admin', ADMIN, ['admin'], null);
  insertToken('expiring', EXPIRING, ['read', 'mcp'], EXPIRES_AT);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('POST /api/tokens with an optional expiry', () => {
  const create = (body: unknown) =>
    createToken(request('/api/tokens', ADMIN, { method: 'POST', body }));

  it('creates a never-expiring token when the request carries no expiry', async () => {
    for (const body of [{ label: 'legacy client', scopes: ['read'] }, { expiresInDays: null }]) {
      const res = await create(body);
      expect(res.status).toBe(201);
      const created = await res.json();
      expect(created.token).toMatch(/^cs_[0-9a-f]{48}$/);
      expect(created.expiresAt).toBeNull();
      expect(
        inner().prepare('SELECT expires_at FROM api_tokens WHERE id = ?').get(created.id),
      ).toEqual({ expires_at: null });
    }
  });

  it('creates a token that expires the given number of days from now', async () => {
    const res = await create({ label: 'ci', scopes: ['read', 'write'], expiresInDays: 30 });
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created).toMatchObject({
      label: 'ci',
      scopes: ['read', 'write'],
      expiresAt: '2027-01-09T12:00:00.000Z',
    });
    expect(
      inner().prepare('SELECT expires_at FROM api_tokens WHERE id = ?').get(created.id),
    ).toEqual({ expires_at: '2027-01-09T12:00:00.000Z' });
  });

  it('accepts the bounds of the range', async () => {
    expect((await (await create({ expiresInDays: 1 })).json()).expiresAt).toBe(
      '2026-12-11T12:00:00.000Z',
    );
    expect((await create({ expiresInDays: MAX_TOKEN_EXPIRY_DAYS })).status).toBe(201);
  });

  it.each([
    ['zero', 0],
    ['a negative number', -7],
    ['a fraction', 1.5],
    ['more than the maximum', MAX_TOKEN_EXPIRY_DAYS + 1],
    ['a numeric string', '30'],
    ['a date string', '2027-01-01T00:00:00.000Z'],
    ['a boolean', true],
  ])('rejects %s with a 400 that names the field, and creates nothing', async (_name, value) => {
    const before = inner().prepare('SELECT COUNT(*) AS n FROM api_tokens').get();
    const res = await create({ label: 'x', expiresInDays: value });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/^expiresInDays: /);
    expect(inner().prepare('SELECT COUNT(*) AS n FROM api_tokens').get()).toEqual(before);
  });

  it('documents the same range in the OpenAPI contract', () => {
    const spec = getOpenApiSpec(BASE) as unknown as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const text = JSON.stringify(spec.paths['/api/tokens'].post);
    expect(text).toContain(
      `"expiresInDays":{"type":"integer","minimum":1,"maximum":${MAX_TOKEN_EXPIRY_DAYS}`,
    );
    expect(JSON.stringify(spec.paths['/api/tokens'].get)).toContain('"expiresAt"');
  });
});

describe('GET /api/tokens', () => {
  it('reports the expiry of each token, null for one that never expires', async () => {
    const res = await listTokens(request('/api/tokens', ADMIN));
    expect(res.status).toBe(200);
    const { tokens } = (await res.json()) as { tokens: { id: string; expiresAt: string | null }[] };
    expect(Object.fromEntries(tokens.map((t) => [t.id, t.expiresAt]))).toEqual({
      admin: null,
      expiring: EXPIRES_AT,
    });
  });

  it('still lists a token after it expired', async () => {
    vi.setSystemTime(new Date('2027-06-01T00:00:00.000Z'));
    const { tokens } = (await (await listTokens(request('/api/tokens', ADMIN))).json()) as {
      tokens: { id: string }[];
    };
    expect(tokens.map((t) => t.id).sort()).toEqual(['admin', 'expiring']);
  });
});

describe('an expired token is rejected like an unknown one', () => {
  const paths: [string, (token: string) => Response | Promise<Response>][] = [
    ['REST (GET /api/stashes)', (token) => listStashes(request('/api/stashes', token))],
    [
      'POST /api/tokens/validate',
      (token) => validateToken(request('/api/tokens/validate', token, { method: 'POST' })),
    ],
    ['GET /api/admin/session', (token) => adminSession(request('/api/admin/session', token))],
    ['POST /mcp', mcpCall],
  ];

  it.each(paths)('%s', async (_name, call) => {
    // Inside its lifetime the token works...
    const before = await shape(await call(EXPIRING));
    const unknown = await shape(await call(UNKNOWN));
    expect(before).not.toEqual(unknown);

    // ...and from the expiry on it gets the unknown-token response, to the byte.
    vi.setSystemTime(new Date(EXPIRES_AT));
    expect(await shape(await call(EXPIRING))).toEqual(unknown);
  });

  it('answers with the documented statuses', async () => {
    vi.setSystemTime(new Date(EXPIRES_AT));
    expect((await listStashes(request('/api/stashes', EXPIRING))).status).toBe(403);
    expect(
      await (
        await validateToken(request('/api/tokens/validate', EXPIRING, { method: 'POST' }))
      ).json(),
    ).toEqual({ valid: false, scopes: [] });
    const viaMcp = await mcpCall(EXPIRING);
    expect(viaMcp.status).toBe(401);
    expect(viaMcp.headers.get('www-authenticate')).toBe('Bearer realm="ClawStash"');
  });

  it('serves MCP and REST with the token until then', async () => {
    expect((await listStashes(request('/api/stashes', EXPIRING))).status).toBe(200);
    const viaMcp = await mcpCall(EXPIRING);
    expect(viaMcp.status).toBe(200);
    expect(JSON.stringify(await viaMcp.json())).toContain('list_stashes');
  });

  it('leaves a token without an expiry working indefinitely', async () => {
    vi.setSystemTime(new Date('2126-01-01T00:00:00.000Z'));
    expect((await listTokens(request('/api/tokens', ADMIN))).status).toBe(200);
  });
});
