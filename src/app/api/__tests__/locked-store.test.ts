import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/stashes/[id]/route';
import { POST as mcp } from '@/app/mcp/route';
import { getDb } from '@/server/singleton';

const dir = mkdtempSync(join(tmpdir(), 'clawstash-locked-'));
const path = join(dir, 'store.db');

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  let db: InstanceType<typeof ClawStashDB> | undefined;
  return { getDb: () => (db ??= new ClawStashDB(path)) };
});

/** A read adds a row to the access log; that it cannot must not cost the answer. */
let other: Database.Database;
beforeAll(() => {
  vi.stubEnv('ADMIN_PASSWORD', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getDb().knowledge.db.pragma('busy_timeout = 0');
  other = new Database(path);
});
afterAll(() => {
  other.close();
  getDb().close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it('answers a read over REST and MCP while another process holds the write lock', async () => {
  const { id } = getDb().createStash({ files: [{ filename: 'a.md', content: 'one' }] });
  const rest = () =>
    GET(new NextRequest(`http://localhost:3000/api/stashes/${id}`), {
      params: Promise.resolve({ id }),
    });
  const overMcp = () => {
    const params = { name: 'read_stash_file', arguments: { id, filename: 'a.md' } };
    const init = {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
    };
    return mcp(new NextRequest('http://localhost:3000/mcp', init));
  };

  other.exec('BEGIN IMMEDIATE');
  try {
    const res = await rest();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id });
    const { result } = await (await overMcp()).json();
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('one');
  } finally {
    other.exec('ROLLBACK');
  }
  expect(getDb().getAccessLog(id)).toEqual([]);
  await rest();
  expect(getDb().getAccessLog(id)).toHaveLength(1);
});
