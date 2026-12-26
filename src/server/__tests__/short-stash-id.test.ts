import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ClawStashDB, isAmbiguousStashIdError } from '../db';
import type { TokenScope } from '../db';
import { createMcpServer } from '../mcp-server';

/** Two stashes that share their first characters, one that stands alone. */
const TWIN_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const TWIN_B = 'aaaaaaaa-1222-4222-8222-222222222222';
const ALONE = 'bbbbbbbb-3333-4333-8333-333333333333';

function importStashes(db: ClawStashDB, ids: string[]): void {
  const created_at = '2026-01-02T00:00:00.000Z';
  db.importAllData({
    stashes: ids.map((id) => ({
      id,
      name: `Name ${id}`,
      description: '',
      tags: '[]',
      metadata: '{}',
      created_at,
      updated_at: created_at,
    })),
    stash_files: ids.map((id) => ({
      id: `file-${id}`,
      stash_id: id,
      filename: 'a.md',
      content: 'caddy notes',
      language: 'markdown',
      sort_order: 0,
    })),
    stash_versions: [],
    stash_version_files: [],
  });
}

let db: ClawStashDB;

beforeEach(() => {
  db = new ClawStashDB(':memory:');
  importStashes(db, [TWIN_A, TWIN_B, ALONE]);
});

afterEach(() => db.close());

describe('resolveStashId', () => {
  it('takes a full ID and any unambiguous start of 8 characters or more', () => {
    expect(db.resolveStashId(ALONE)).toBe(ALONE);
    for (const length of [8, 9, 13, 35]) {
      expect(db.resolveStashId(ALONE.slice(0, length))).toBe(ALONE);
    }
    expect(db.resolveStashId('aaaaaaaa-11')).toBe(TWIN_A);
    expect(db.resolveStashId('aaaaaaaa-12')).toBe(TWIN_B);
  });

  it('refuses to guess between two stashes', () => {
    for (const prefix of ['aaaaaaaa', 'aaaaaaaa-', 'aaaaaaaa-1']) {
      let error: unknown;
      try {
        db.resolveStashId(prefix);
      } catch (err) {
        error = err;
      }
      expect(isAmbiguousStashIdError(error), prefix).toBe(true);
      expect((error as Error).message).toContain(`"${prefix}" is ambiguous`);
    }
  });

  it('finds nothing for unknown, too short or malformed input', () => {
    for (const input of [
      '',
      'b',
      'bbbbbbb',
      'cccccccc',
      `${ALONE}0`,
      'bbbbbbbb-4',
      '%',
      'bbbbbbbb%',
      'bbbbbbb_',
      '________',
      'bbbbbbbb*',
      "bbbbbbbb' OR '1'='1",
      ' bbbbbbbb',
      'bbbbbbbb\n',
      'BBBBBBBB',
    ]) {
      expect(db.resolveStashId(input), JSON.stringify(input)).toBeNull();
    }
  });

  it('takes imported IDs of another shape whole only', () => {
    importStashes(db, ['note-1000', 'note-10001', 'x', 'cccccccc', `cccccccc${ALONE.slice(8)}`]);
    expect(db.resolveStashId('note-1000')).toBe('note-1000');
    expect(db.resolveStashId('x')).toBe('x');
    // An exact match wins over the start of another ID.
    expect(db.resolveStashId('cccccccc')).toBe('cccccccc');
    // Once deleted, the ID must not slide over to its neighbour.
    db.deleteStash('note-1000');
    expect(db.resolveStashId('note-1000')).toBeNull();
  });

  it('looks every step up in the primary key', () => {
    const inner = (db as unknown as { db: Database.Database }).db;
    const prepare = vi.spyOn(inner, 'prepare');
    expect(db.resolveStashId('bbbbbbbb')).toBe(ALONE);
    const statements = prepare.mock.calls.map(([sql]) => sql);
    prepare.mockRestore();

    // The statements as they were prepared; only the plan matters, not the values.
    const plans = statements.map((sql) =>
      inner
        .prepare(`EXPLAIN QUERY PLAN ${sql.replace(/\?|@\w+/g, "'x'")}`)
        .all()
        .map((row) => (row as { detail: string }).detail)
        .join('; '),
    );
    expect(plans).toEqual([
      expect.stringMatching(/^SEARCH stashes USING COVERING INDEX \S+ \(id=\?\)$/),
      expect.stringMatching(/^SEARCH stashes USING COVERING INDEX \S+ \(id>\? AND id<\?\)$/),
    ]);
  });
});

describe('shortStashIds', () => {
  it('is 8 characters, longer where stashes share them, and resolves back', () => {
    const ids = [TWIN_A, TWIN_B, ALONE];
    const short = db.shortStashIds(ids);
    expect([...short.values()]).toEqual(['aaaaaaaa-11', 'aaaaaaaa-12', 'bbbbbbbb']);
    for (const id of ids) expect(db.resolveStashId(short.get(id)!)).toBe(id);
  });

  it('considers stashes outside the list', () => {
    expect(db.shortStashIds([TWIN_A]).get(TWIN_A)).toBe('aaaaaaaa-11');
  });

  it('shows an imported ID of another shape whole and steps aside for it', () => {
    const beside = `cccccccc${ALONE.slice(8)}`;
    importStashes(db, ['cccccccc', beside, 'note-10001']);
    const short = db.shortStashIds(['cccccccc', beside, 'note-10001']);
    expect([...short.values()]).toEqual(['cccccccc', 'cccccccc-', 'note-10001']);
    expect(db.resolveStashId('cccccccc-')).toBe(beside);
  });
});

describe('short IDs over MCP', () => {
  let close: (() => Promise<void>)[] = [];

  async function connect(scopes: TokenScope[]) {
    const server = createMcpServer(db, 'http://localhost:3000', { scopes });
    const client = new Client({ name: 'short-id-test', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    close.push(async () => {
      await client.close();
      await server.close();
    });
    return async (name: string, args: Record<string, unknown> = {}) => {
      const result = (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        content: { text: string }[];
      };
      return { isError: result.isError === true, text: result.content[0].text };
    };
  }

  afterEach(async () => {
    await Promise.all(close.map((c) => c()));
    close = [];
  });

  /** Every tool with an `id`, with the arguments it needs besides. */
  const ID_TOOLS: [string, Record<string, unknown>][] = [
    ['read_stash', {}],
    ['read_stash', { include_content: true }],
    ['read_stash_file', { filename: 'a.md' }],
    ['update_stash', { name: 'Renamed' }],
    ['archive_stash', { archived: true }],
    ['delete_stash', {}],
  ];

  it('lists and search show short IDs without indentation', async () => {
    const call = await connect(['read', 'mcp']);
    for (const [name, args] of [
      ['list_stashes', {}],
      ['list_stashes', { search: 'caddy' }],
      ['search_stashes', { query: 'caddy' }],
    ] as const) {
      const { text } = await call(name, args);
      expect(text).not.toMatch(/\n/);
      const ids = (JSON.parse(text).stashes as { id: string }[]).map((s) => s.id).sort();
      expect(ids).toEqual(['aaaaaaaa-11', 'aaaaaaaa-12', 'bbbbbbbb']);
    }
  });

  it('every tool with an id takes a short one', async () => {
    const call = await connect(['read', 'write', 'mcp']);
    for (const [name, args] of ID_TOOLS) {
      const { isError, text } = await call(name, { id: 'bbbbbbbb', ...args });
      expect(isError, `${name}: ${text}`).toBe(false);
      // The file read says nothing about its stash; everything else gives the full ID.
      if (name !== 'read_stash_file') expect(text).toContain(ALONE);
    }
    expect(db.stashExists(ALONE)).toBe(false);
  });

  it('records the full ID in the access log and the deletion audit', async () => {
    const call = await connect(['read', 'write', 'mcp']);
    for (const [name, args] of ID_TOOLS.slice(0, 5)) await call(name, { id: 'bbbbbbbb', ...args });
    expect(
      db
        .getAccessLog(ALONE)
        .map((e) => e.action)
        .sort(),
    ).toEqual(['archive', 'read', 'read', 'read_file:a.md', 'update']);

    const { text } = await call('delete_stash', { id: 'bbbbbbbb' });
    expect(text).toBe(`Stash "Renamed" (${ALONE}) deleted successfully.`);
    expect(db.getDeletionAudit()[0]).toMatchObject({ stash_id: ALONE, stash_name: 'Renamed' });
  });

  it('an ambiguous, unknown or too short ID is an error and changes nothing', async () => {
    const call = await connect(['read', 'write', 'mcp']);
    for (const [name, args] of ID_TOOLS) {
      const ambiguous = await call(name, { id: 'aaaaaaaa', ...args });
      expect(ambiguous.isError, name).toBe(true);
      expect(ambiguous.text).toMatch(/^Error: Stash ID "aaaaaaaa" is ambiguous/);

      const unknown = await call(name, { id: 'dddddddd', ...args });
      expect(unknown).toEqual({ isError: true, text: 'Error: Stash "dddddddd" not found.' });

      const tooShort = await call(name, { id: 'bbbb', ...args });
      expect(tooShort.isError, name).toBe(true);
      expect(tooShort.text).toMatch(/at least its first 8 characters/);
    }
    expect(db.listStashes().total).toBe(3);
    expect(db.getStash(TWIN_A)).toMatchObject({ archived: false, name: `Name ${TWIN_A}` });
  });

  it('says that no stash matches every word only as far as it looked', async () => {
    db.updateStash(TWIN_A, {
      tags: ['x'],
      files: [{ filename: 'a.md', content: 'caddy keycloak' }],
    });
    db.updateStash(ALONE, { tags: ['y'] });
    const call = await connect(['read', 'mcp']);
    const note = async (name: string, args: Record<string, unknown>) =>
      JSON.parse((await call(name, args)).text).note;

    expect(await note('search_stashes', { query: 'caddy keycloak' })).toBeUndefined();
    const filtered = /^No stash with this filter holds all words/;
    expect(await note('search_stashes', { query: 'caddy keycloak', tag: 'y' })).toMatch(filtered);
    expect(await note('list_stashes', { search: 'caddy keycloak', tag: 'y' })).toMatch(filtered);
    db.archiveStash(TWIN_A, true);
    expect(await note('search_stashes', { query: 'caddy keycloak', archived: false })).toMatch(
      filtered,
    );
    expect(await note('search_stashes', { query: 'caddy nowhere' })).toMatch(
      /^No stash holds all words/,
    );
  });

  it('answers with an empty files list once the last file is gone', async () => {
    const call = await connect(['read', 'write', 'mcp']);
    const updated = await call('update_stash', { id: 'bbbbbbbb', name: '', files: [] });
    expect(JSON.parse(updated.text)).toEqual({ id: ALONE, version: 2, files: [] });
    for (const include_content of [false, true]) {
      const read = await call('read_stash', { id: 'bbbbbbbb', include_content });
      expect(JSON.parse(read.text).files).toEqual([]);
    }
  });

  it('checks the scope before it looks at the ID', async () => {
    const call = await connect(['read', 'mcp']);
    for (const id of ['bbbbbbbb', 'aaaaaaaa', 'dddddddd']) {
      const { isError, text } = await call('delete_stash', { id });
      expect(isError).toBe(true);
      expect(text).toContain('requires the "write" scope');
    }
    expect(db.stashExists(ALONE)).toBe(true);
  });
});
