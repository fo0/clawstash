import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as levels } from '@/app/api/overview/levels/route';
import { GET as list } from '@/app/api/stashes/route';
import { POST as mcp } from '@/app/mcp/route';
import { MAX_WAITING_SEARCHES } from '@/server/search-queue';
import { getDb } from '@/server/singleton';

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});

vi.stubEnv('ADMIN_PASSWORD', '');

/** All ways to a search share one queue: how long it may get, and who is left out. */
const url = (path: string) => `http://localhost:3000${path}`;
const byList = (signal?: AbortSignal) =>
  list(new NextRequest(url('/api/stashes?search=proxy'), { signal }));
const byMap = (signal?: AbortSignal) =>
  levels(new NextRequest(url('/api/overview/levels?search=proxy'), { signal }));
const call = (name: string, args: object, signal?: AbortSignal) => {
  const params = { name, arguments: args };
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params });
  return mcp(new NextRequest(url('/mcp'), { method: 'POST', headers, body, signal }));
};
const byTool = (signal?: AbortSignal) => call('search_stashes', { query: 'proxy' }, signal);
const byListTool = (signal?: AbortSignal) => call('list_stashes', { search: 'proxy' }, signal);
const ways = { byList, byMap, byTool, byListTool };

const text = 'The server is busy with other searches. Try again in a few seconds.';
let atWork: Promise<void>;
let end: () => void;

beforeEach(async () => {
  getDb().createStash({ name: 'Proxy', files: [{ filename: 'a.md', content: 'proxy' }] });
  // A search at work, so that the others wait for as long as a test needs.
  await new Promise<void>((started) => {
    atWork = getDb().searches.inTurn(() => {
      started();
      return new Promise<void>((resolve) => (end = resolve));
    });
  });
});
afterEach(async () => {
  end();
  await atWork;
  vi.restoreAllMocks();
});

describe('more searches than may wait', () => {
  it('are refused on every way, and what is no search is answered', async () => {
    const waiting = Array.from({ length: MAX_WAITING_SEARCHES }, () => byList());

    for (const way of [byList, byMap]) {
      const res = await way();
      expect(res.status).toBe(503);
      expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(await res.json()).toEqual({ error: text });
    }
    for (const way of [byTool, byListTool]) {
      const { result } = await (await way()).json();
      expect(result).toMatchObject({ isError: true, content: [{ text: `Error: ${text}` }] });
    }
    expect((await list(new NextRequest(url('/api/stashes')))).status).toBe(200);
    expect((await list(new NextRequest(url('/api/stashes?sort=name')))).status).toBe(200);
    expect((await levels(new NextRequest(url('/api/overview/levels')))).status).toBe(200);
    expect((await (await call('list_stashes', {})).json()).result.isError).toBeFalsy();

    end();
    for (const res of await Promise.all(waiting)) {
      expect(res.status).toBe(200);
      expect((await res.json()).total).toBeGreaterThan(0);
    }
  });
});

describe('a search whose caller is gone before its turn', () => {
  it.each(Object.entries(ways))('is never done (%s)', async (_name, way) => {
    const db = getDb();
    const searched = [vi.spyOn(db, 'searchStashes'), vi.spyOn(db, 'searchHits')];
    const caller = new AbortController();
    const left = way(caller.signal);
    caller.abort();
    const stayed = byList();
    end();
    await left;
    expect((await stayed).status).toBe(200);
    expect(searched.map((it) => it.mock.calls.length)).toEqual([1, 0]);
  });
});
