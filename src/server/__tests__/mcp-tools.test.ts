import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ClawStashDB } from '../db';
import { runBuilderToEnd } from '../knowledge/builder';
import { createMcpServer, type McpAuthContext } from '../mcp-server';

/** What the tools say beyond the content of a stash, over the path of a remote client. */

type Result = { isError?: boolean; content: { type: string; text?: string }[] };

let db: ClawStashDB;
let closers: (() => Promise<void>)[];

async function connect(auth: McpAuthContext) {
  const server = createMcpServer(db, 'https://stash.example.com', auth);
  const client = new Client({ name: 'tools-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  closers.push(async () => {
    await client.close();
    await server.close();
  });
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as Result;
  return {
    call,
    async json(name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> {
      const result = await call(name, args);
      expect(result.isError, result.content[0].text).toBeFalsy();
      return JSON.parse(result.content[0].text!);
    },
    async error(name: string, args: Record<string, unknown> = {}): Promise<string> {
      const result = await call(name, args);
      expect(result.isError).toBe(true);
      return result.content[0].text!;
    },
  };
}

let agent: Awaited<ReturnType<typeof connect>>;

const table = (version: string) =>
  `# Services\n\n| Service | Host | Version |\n| --- | --- | --- |\n| Caddy | node-1 | ${version} |\n`;
const md = (content: string, filename = 'page.md') => [{ filename, content }];
const short = (id: string) => id.slice(0, 8);
const actions = (id: string) => db.getAccessLog(id).map(({ action }) => action);

beforeEach(async () => {
  db = new ClawStashDB(':memory:');
  closers = [];
  agent = await connect({ scopes: ['read', 'write', 'mcp'], client: 'my agent' });
});

afterEach(async () => {
  for (const close of closers) await close();
  db.close();
});

/** Moves the stash and its files into the past, as if written then. */
function age(id: string, at: string): void {
  const raw = (db as unknown as { db: import('better-sqlite3').Database }).db;
  raw
    .prepare('UPDATE stashes SET created_at = @at, updated_at = @at WHERE id = @id')
    .run({ at, id });
  raw.prepare('UPDATE stash_files SET updated_at = @at WHERE stash_id = @id').run({ at, id });
  raw
    .prepare('UPDATE stash_versions SET created_at = @at, started_at = @at WHERE stash_id = @id')
    .run({ at, id });
}

describe('get_overview', () => {
  it('answers an empty store without empty fields', async () => {
    expect(await agent.json('get_overview')).toEqual({
      total: 0,
      since: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
  });

  it('says so while the index is still being built', async () => {
    for (let i = 0; i < 12; i++) db.createStash({ name: `Note ${i}`, files: md(`text ${i}`) });
    db.knowledge.reset();
    const overview = await agent.json('get_overview');
    expect(overview.note).toMatch(/still being built/);
    expect(overview).toMatchObject({ total: 12, changed_total: 12 });
    expect(overview.changed).toHaveLength(8);
    expect(overview).not.toHaveProperty('main');
  });

  it('names the main stashes, how they stand and what changed', async () => {
    const hub = db.createStash({
      name: 'Proxy hub',
      tags: ['ops'],
      files: md(table('2.11.7')),
      state: 'Runs since 1 May.',
    });
    const page = db.createStash({ name: 'Certificates', files: md('Renewed every month.') });
    db.knowledge.links.set(page.id, [{ to: hub.id, as: 'part_of' }], 'test');
    const old = db.createStash({ name: 'Old proxy', files: md('Gone.') });
    db.archiveStash(old.id, true);
    for (const { id } of [hub, page, old]) age(id, '2026-01-05T00:00:00.000Z');
    db.updateStash(hub.id, { files: md(table('2.11.9')) });
    runBuilderToEnd(db);

    const overview = await agent.json('get_overview', { since: '2026-02-01' });
    expect(overview).toMatchObject({ total: 3, ended: 1, since: '2026-02-01', tags: { ops: 1 } });
    // Both rank the same, so their ids decide which one comes first.
    expect(overview.main).toHaveLength(2);
    expect(overview.main).toEqual(
      expect.arrayContaining([
        { id: short(hub.id), name: 'Proxy hub', state: 'Runs since 1 May.' },
        // The first sentence of the page is not passed off as a state.
        { id: short(page.id), name: 'Certificates', about: 'Renewed every month.' },
      ]),
    );
    expect(overview.changed).toEqual([
      {
        id: short(hub.id),
        name: 'Proxy hub',
        changed: ['Caddy 2.11.7 → 2.11.9'],
        line: 'page.md:5',
      },
    ]);
    expect(overview).not.toHaveProperty('note');
  });

  it('refuses a date it cannot read, by name', async () => {
    for (const tool of ['get_overview', 'list_stashes']) {
      expect(await agent.error(tool, { since: 'last week' })).toBe(
        `Error: Invalid 'since' value "last week". Use an ISO 8601 date or "seen".`,
      );
    }
  });

  it('does not repeat long input in an error', async () => {
    const long = 'x'.repeat(100_000);
    const files = [{ filename: 'a.md', content: '# One' }];
    const { id } = db.createStash({ files });
    const calls: [string, Record<string, unknown>][] = [
      ['get_overview', { since: long }],
      ['read_stash', { id: long }],
      ['read_stash_file', { id, filename: long }],
      ['read_stash_file', { id, filename: 'a.md', section: long }],
      ['read_stash_file', { id, filename: 'a.md', lines: long }],
    ];
    for (const [tool, args] of calls) {
      const text = await agent.error(tool, args);
      expect(text).toMatch(/"x+…"/);
      expect(text.length).toBeLessThan(300);
    }
  });
});

describe('list_stashes with since', () => {
  it('lists only what changed, newest change first, with old and new values', async () => {
    const quiet = db.createStash({ name: 'Quiet', files: md('Nothing new.') });
    const proxy = db.createStash({ name: 'Proxy', files: md(table('2.11.7')) });
    for (const { id } of [quiet, proxy]) age(id, '2026-01-05T00:00:00.000Z');
    // A new name is no news: the text is the same.
    db.updateStash(quiet.id, { name: 'Quiet page' });
    db.updateStash(proxy.id, { files: md(table('2.11.9')) });
    age(db.createStash({ name: 'Note', files: md('New.') }).id, '2026-03-01T00:00:00.000Z');

    const { stashes, ...rest } = await agent.json('list_stashes', { since: '2026-02-01' });
    expect(rest).toEqual({ since: '2026-02-01', total: 2 });
    expect(stashes).toEqual([
      expect.objectContaining({ name: 'Proxy', changed: ['Caddy 2.11.7 → 2.11.9'] }),
      expect.objectContaining({ name: 'Note', new: true, updated: '2026-03-01' }),
    ]);
  });

  it('counts from what the owner has seen with "seen"', async () => {
    age(db.createStash({ name: 'Seen', files: md('a') }).id, '2026-01-05T00:00:00.000Z');
    db.knowledge.setSeen('2026-02-01T00:00:00.000Z');
    db.createStash({ name: 'Unseen', files: md('b') });
    const { since, stashes } = await agent.json('list_stashes', { since: 'seen' });
    expect(since).toBe('2026-02-01');
    expect(stashes.map(({ name }: { name: string }) => name)).toEqual(['Unseen']);
  });
});

describe('search', () => {
  it('puts the table row that answers on top, on the first page only', async () => {
    const { id } = db.createStash({ name: 'Report', tags: ['ops'], files: md(table('2.11.9')) });
    const row = 'Caddy · Host: node-1 · Version: 2.11.9';
    for (const [tool, name] of [
      ['search_stashes', 'query'],
      ['list_stashes', 'search'],
    ]) {
      const found = await agent.json(tool, { [name]: 'caddy' });
      expect(found.rows).toEqual([
        expect.objectContaining({ row, in: 'Report', id: short(id), line: 'page.md:5' }),
      ]);
      expect(await agent.json(tool, { [name]: 'caddy', page: 2 })).not.toHaveProperty('rows');
      expect(await agent.json(tool, { [name]: 'caddy', tag: 'x' })).not.toHaveProperty('rows');
    }
  });

  it('marks a replaced stash as ended', async () => {
    const old = db.createStash({ name: 'Proxy 2025', files: md('Proxy notes') });
    db.createStash({
      name: 'Proxy 2026',
      files: md('Proxy notes'),
      links: [{ to: old.id, as: 'replaces' }],
    });
    const { stashes } = await agent.json('search_stashes', { query: 'proxy' });
    const ended = Object.fromEntries(
      stashes.map((hit: { name: string; ended?: boolean }) => [hit.name, hit.ended]),
    );
    expect(ended).toEqual({ 'Proxy 2025': true, 'Proxy 2026': undefined });
  });
});

describe('read_stash', () => {
  it('shows state, links and what belongs to it, each other stash once', async () => {
    const hub = db.createStash({ name: 'Proxy hub', files: md(table('2.11.9')) });
    const { id } = db.createStash({
      name: 'Certificates',
      files: md('For the Proxy hub.'),
      state: 'Renewed on 1 May.',
      links: [{ to: hub.id, as: 'part_of' }],
    });
    runBuilderToEnd(db);
    const page = await agent.json('read_stash', { id });
    expect(page.state).toBe('Renewed on 1 May.');
    // Whole, because an agent sends it back whole.
    expect(page.metadata).toEqual({ state: 'Renewed on 1 May.' });
    expect(page.links).toEqual([{ to: short(hub.id), as: 'part_of', name: 'Proxy hub' }]);
    expect(page).not.toHaveProperty('related');
    expect(page).not.toHaveProperty('belongs');

    const back = await agent.json('read_stash', { id: hub.id });
    expect(back.related).toEqual([{ id: short(id), name: 'Certificates', why: 'has as part' }]);
    expect(back).not.toHaveProperty('state');
    expect(back).not.toHaveProperty('links');
    expect(back).not.toHaveProperty('note');

    db.knowledge.reset();
    const early = await agent.json('read_stash', { id: hub.id });
    expect(early.related).toEqual(back.related);
    expect(early.note).toMatch(/still being built/);
  });
});

describe('read_stash_file', () => {
  it('gives a section or lines, and logs either as a read of the file', async () => {
    const { id } = db.createStash({ files: md('# A\none\n## B\ntwo') });
    expect(await agent.json('read_stash_file', { id, filename: 'page.md', section: 'B' })).toEqual({
      ...{ filename: 'page.md', lines: '3-4', total_lines: 4, content: '## B\ntwo' },
    });
    const lines = await agent.json('read_stash_file', { id, filename: 'page.md', lines: '2' });
    expect(lines.content).toBe('one');
    expect(await agent.error('read_stash_file', { id, filename: 'page.md', section: 'C' })).toMatch(
      /Sections: "A", "B"/,
    );
    expect(actions(id)).toEqual(['read_file:page.md', 'read_file:page.md']);
  });

  it('refuses a part of a binary file', async () => {
    const { id } = db.createStash({
      files: [{ filename: 'x.png', content: 'AAEC', encoding: 'base64' }],
    });
    const message = await agent.error('read_stash_file', { id, filename: 'x.png', lines: '1' });
    expect(message).toMatch(/binary file/);
  });
});

describe('writes with state and links', () => {
  it('answers with related stashes, and with pages that may be outdated as a hint', async () => {
    const page = db.createStash({ name: 'Proxy page', files: md(table('2.11.7')) });
    const created = await agent.json('create_stash', {
      name: 'Update round',
      files: md(table('2.11.9')),
      state: 'Caddy runs 2.11.9.',
      links: [{ to: short(page.id), as: 'see' }],
    });
    expect(created).toMatchObject({
      version: 1,
      files: ['page.md'],
      related: [{ id: short(page.id), name: 'Proxy page', why: 'see' }],
      check: [{ id: short(page.id), name: 'Proxy page', says: 'Caddy 2.11.7', line: 'page.md:5' }],
    });
    expect(created.check_hint).toMatch(
      /hint, sometimes wrong.*may still say.*Look before you change/,
    );
    expect(db.getStash(created.id)).toMatchObject({
      state: 'Caddy runs 2.11.9.',
      links: [{ to: page.id, as: 'see' }],
    });
    expect(db.exportAllData().stash_links).toMatchObject([{ created_by: 'mcp' }]);
  });

  it('makes no version of state and links alone, and logs what it was', async () => {
    const hub = db.createStash({ name: 'Hub', files: md('a') });
    const { id } = db.createStash({ name: 'Page', files: md('b') });
    const before = db.getStash(id)!;
    const base = { id, version: 1, name: 'Page' };

    const state = { id: short(id), state: 'Done.' };
    expect(await agent.json('update_stash', state)).toEqual({ ...base, saved: true });
    expect(await agent.json('update_stash', state)).toEqual({ ...base, unchanged: true });
    expect(await agent.json('update_stash', { id })).toEqual({ ...base, unchanged: true });
    expect(
      await agent.json('update_stash', { id, links: [{ to: short(hub.id), as: 'part_of' }] }),
    ).toEqual({
      ...base,
      saved: true,
      related: [{ id: short(hub.id), name: 'Hub', why: 'part of' }],
    });

    const { version, updated_at } = db.getStash(id)!;
    expect({ version, updated_at }).toEqual({ version: 1, updated_at: before.updated_at });
    expect(actions(id).sort()).toEqual(['links', 'state']);

    // An empty set removes them, an empty state too.
    await agent.json('update_stash', { id, links: [], state: '' });
    expect(db.getStash(id)).not.toHaveProperty('state');
    expect(db.getStash(id)?.links ?? []).toEqual([]);
  });

  it('logs a new version as update, state or not', async () => {
    const { id } = db.createStash({ files: md('a') });
    await agent.json('update_stash', { id, files: md('b'), state: 'Done.' });
    expect(actions(id)).toEqual(['update']);
    // Something else in `metadata.state` stays in the history.
    const other = db.createStash({ files: md('a'), metadata: { state: { open: 2 } } });
    expect(await agent.json('update_stash', { id: other.id, state: 'Done.' })).toMatchObject({
      version: 2,
      files: ['page.md'],
    });
    expect(actions(other.id)).toEqual(['update']);
  });

  it('refuses a link that does not fit, names it and stores nothing', async () => {
    const { id } = db.createStash({ name: 'Page', files: md('a') });
    const wrong = { links: [{ to: 'deadbeef', as: 'see' }] };
    for (const args of [wrong, { ...wrong, files: md('b'), state: 'x' }]) {
      const message = await agent.error('update_stash', { id, ...args });
      expect(message).toBe('Error: Link target "deadbeef" not found.');
    }
    expect(await agent.error('create_stash', { files: md('a'), ...wrong })).toContain('"deadbeef"');
    expect(await agent.error('update_stash', { id, links: [{ to: id, as: 'see' }] })).toMatch(
      /cannot link to itself/,
    );
    expect(db.listStashes().total).toBe(1);
    expect(db.getStash(id)).toMatchObject({ version: 1, files: [{ content: 'a' }] });
    expect(actions(id)).toEqual([]);
  });

  it('refuses them for a token without write, the same whether they would work or not', async () => {
    const reader = await connect({ scopes: ['read', 'mcp'] });
    const { id } = db.createStash({ name: 'Page', files: md('a') });
    const other = db.createStash({ name: 'Other', files: md('b') });
    const calls = [
      { id, state: 'Done.' },
      { id, links: [{ to: other.id, as: 'see' }] },
      { id, links: [{ to: 'deadbeef', as: 'see' }] },
      { id: 'deadbeef', state: 'Done.' },
    ];
    const messages = await Promise.all(calls.map((args) => reader.error('update_stash', args)));
    expect(new Set(messages).size).toBe(1);
    expect(messages[0]).toContain('requires the "write" scope');
    expect(db.getStash(id)?.state).toBeUndefined();
    expect(await reader.json('get_overview')).toMatchObject({ total: 2 });
  });
});

describe('access log', () => {
  it('names the caller, and nobody without a name', async () => {
    const { id } = await agent.json('create_stash', { files: md('a') });
    await agent.json('read_stash', { id });
    await agent.json('archive_stash', { id, archived: true });
    await (await connect({ scopes: ['admin', 'mcp'] })).json('read_stash', { id });
    const log = db.getAccessLog(id).map(({ action, client }) => `${action} ${client ?? '-'}`);
    expect(log.sort()).toEqual(['archive my agent', 'create my agent', 'read -', 'read my agent']);
  });
});
