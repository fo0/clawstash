import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ClawStashDB } from '../db';
import { createMcpServer } from '../mcp-server';

/**
 * MCP surface of the per-file attachment / encoding fields (#802), driven
 * through the SDK client so the tool schemas (incl. the base64 refinement)
 * run exactly as for a remote client.
 */

type ToolCallResult = { isError?: boolean; content: Array<{ type: string; text?: string }> };

const BYTES = Buffer.from([0, 1, 2, 250, 251, 252, 253]);
const B64 = BYTES.toString('base64');

let db: ClawStashDB;
let client: Client;
let close: () => Promise<void>;

async function call(name: string, args: Record<string, unknown>): Promise<ToolCallResult> {
  return (await client.callTool({ name, arguments: args })) as ToolCallResult;
}

function json(result: ToolCallResult): Record<string, any> {
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.content[0].text!);
}

beforeEach(async () => {
  db = new ClawStashDB(':memory:');
  const server = createMcpServer(db, 'http://localhost:3000', { scopes: ['read', 'write', 'mcp'] });
  client = new Client({ name: 'attachment-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  close = async () => {
    await client.close();
    await server.close();
    db.close();
  };
});

afterEach(async () => {
  await close();
});

const updated_at = expect.any(String);

describe('MCP file attachment / encoding', () => {
  it('create_stash stores base64 as an attachment and reports decoded sizes', async () => {
    const created = json(
      await call('create_stash', {
        name: 'Bin',
        files: [
          { filename: 'notes.md', content: 'hello', attachment: true },
          { filename: 'img.png', content: B64, encoding: 'base64', attachment: false },
        ],
      }),
    );
    expect(created.files).toEqual(['notes.md', 'img.png']);

    const stored = json(await call('read_stash', { id: created.id }));
    expect(stored.files).toEqual([
      { filename: 'notes.md', language: 'markdown', size: 5, attachment: true, updated_at },
      {
        filename: 'img.png',
        size: BYTES.length,
        attachment: true,
        encoding: 'base64',
        updated_at,
      },
    ]);
    expect(stored.total_size).toBe(5 + BYTES.length);
  });

  it('rejects malformed base64 as a tool error', async () => {
    const result = await call('create_stash', {
      files: [{ filename: 'img.png', content: 'nope!', encoding: 'base64' }],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/not valid base64/);
  });

  it('read_stash(include_content) leaves base64 bytes out; read_stash_file returns them', async () => {
    const { id } = json(
      await call('create_stash', {
        files: [
          { filename: 'a.md', content: '# a' },
          { filename: 'img.png', content: B64, encoding: 'base64' },
        ],
      }),
    );

    const full = json(await call('read_stash', { id, include_content: true }));
    expect(full.files[0]).toMatchObject({ filename: 'a.md', content: '# a' });
    // Defaults are left out.
    expect(full.files[0]).not.toHaveProperty('encoding');
    expect(full.files[0]).not.toHaveProperty('attachment');
    expect(full.files[1]).toMatchObject({ filename: 'img.png', encoding: 'base64' });
    expect(full.files[1]).not.toHaveProperty('content');
    expect(full.total_size).toBe(3 + BYTES.length);

    const meta = json(await call('read_stash', { id }));
    expect(meta.files[1]).toMatchObject({ attachment: true, encoding: 'base64', size: 7 });

    const file = json(await call('read_stash_file', { id, filename: 'img.png' }));
    expect(file).toMatchObject({
      filename: 'img.png',
      attachment: true,
      encoding: 'base64',
      size: BYTES.length,
      content: B64,
    });
    expect(file.updated_at).toEqual(expect.any(String));
  });

  it('update_stash accepts the new fields', async () => {
    const { id } = json(
      await call('create_stash', { files: [{ filename: 'a.md', content: 'x' }] }),
    );
    const updated = json(
      await call('update_stash', {
        id,
        files: [{ filename: 'a.md', content: 'x', attachment: true }],
      }),
    );
    expect(updated).toEqual({ id, version: 2, files: ['a.md'] });
    expect(db.getStash(id)?.files[0]).toMatchObject({ attachment: true, encoding: 'utf8' });
  });
});
