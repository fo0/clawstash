import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as login } from '@/app/api/admin/auth/route';
import { POST as importZip } from '@/app/api/admin/import/route';
import { PATCH } from '@/app/api/stashes/[id]/route';
import { POST as create } from '@/app/api/stashes/route';
import { POST as mcp } from '@/app/mcp/route';
import { MAX_REQUEST_SIZE } from '@/server/validation';

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});

/** Large requests: refused in words, and kept only for a caller with a token. */
const MB = 1024 * 1024;
let reads: number;

/** Declares `length` bytes and counts the reads. */
function request(path: string, length: number, body = '{}') {
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        reads++;
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const headers = {
    'content-length': String(length),
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  const init = { method: 'POST', body: stream, headers, duplex: 'half' };
  return new NextRequest(`http://localhost:3000${path}`, init as never);
}
const update = (req: NextRequest) => PATCH(req, { params: Promise.resolve({ id: 'x' }) });

beforeEach(() => {
  reads = 0;
  vi.stubEnv('ADMIN_PASSWORD', '');
});

describe('a request above the limit', () => {
  const words = 'Request body too large (max 50 MB, all files of a stash together)';

  it('is a 413 that names the limit, for a create and an update', async () => {
    for (const route of [create, update]) {
      const res = await route(request('/api/stashes', MAX_REQUEST_SIZE + 1));
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual({ error: words });
    }
  });

  it('is one over MCP as well, as a JSON-RPC error', async () => {
    const res = await mcp(request('/mcp', MAX_REQUEST_SIZE + 1));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      jsonrpc: '2.0',
      error: { code: -32000, message: words },
      id: null,
    });
  });
});

describe('without a token', () => {
  beforeEach(() => void vi.stubEnv('ADMIN_PASSWORD', 'correct horse battery staple'));

  // A client that closes the connection after sending would lose it otherwise.
  it('the 401 comes after the end of the body', async () => {
    for (const route of [create, update, importZip, mcp]) {
      reads = 0;
      const res = await route(request('/', 40 * MB));
      expect(res.status).toBe(401);
      expect(res.headers.get('Connection')).toBeNull();
      expect(reads).toBe(1);
    }
  });

  it('a login takes no more than a password needs', async () => {
    const body = JSON.stringify({ password: 'x'.repeat(1000) });
    expect((await login(request('/api/admin/auth', body.length, body))).status).toBe(401);
    expect((await login(request('/api/admin/auth', 16 * 1024 + 1))).status).toBe(413);
  });

  it('a body that does not end is left, and the connection with it', async () => {
    const part = new Uint8Array(MB);
    const pull = (controller: ReadableStreamDefaultController) => controller.enqueue(part);
    for (const route of [create, update, importZip, mcp, login]) {
      const init = { method: 'POST', body: new ReadableStream({ pull }), duplex: 'half' };
      const res = await route(new NextRequest('http://localhost:3000/', init as never));
      expect(res.status).toBe(route === login ? 413 : 401);
      expect(res.headers.get('Connection')).toBe('close');
    }
  });
});

describe('POST /mcp', () => {
  const call = (files: { filename: string; content: string }[]) => {
    const params = { name: 'create_stash', arguments: { name: 'Large', files } };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params });
    return mcp(request('/mcp', body.length, body));
  };

  it('takes more than the 4 MiB the transport stops at', async () => {
    const files = ['a.txt', 'b.txt'].map((filename) => ({
      filename,
      content: 'x'.repeat(3 * MB),
    }));
    const res = await call(files);
    expect(res.status).toBe(200);
    const { result } = await res.json();
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0].text)).toMatchObject({ files: ['a.txt', 'b.txt'] });
  });

  it('answers what is no JSON with a parse error', async () => {
    const res = await mcp(request('/mcp', 3, '{"a'));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: -32700 } });
  });
});
