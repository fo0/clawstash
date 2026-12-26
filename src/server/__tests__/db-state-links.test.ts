import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ClawStashDB, type StashMutationEvent } from '../db';
import { isLinkError } from '../knowledge/link-store';
import { CreateStashSchema, ImportStashRowSchema, UpdateStashSchema } from '../validation';
import { dump } from './fixtures/dump';

/**
 * State and links (#860): written by agents, often, and without a trace in
 * version history, dates or search.
 */
let db: ClawStashDB;
let events: StashMutationEvent[];
let wrote: ReturnType<typeof vi.spyOn>;

/** Every table but the one named, value for value. */
function dumpWithout(...tables: string[]): Record<string, string[]> {
  const rows = dump(db.knowledge.db);
  for (const table of tables) delete rows[table];
  return rows;
}
const column = (sql: string, ...params: unknown[]) =>
  db.knowledge.db
    .prepare(sql)
    .pluck()
    .all(...params);

const file = (content: string) => ({ filename: 'README.md', content });
const create = (name: string, input: object = {}) =>
  db.createStash({ name, files: [file(name)], ...input }).id;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-01T08:00:00.000Z'), toFake: ['Date'] });
  db = new ClawStashDB(':memory:');
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Watches what a write sets off, from here on and one day later. */
function watch(): void {
  vi.setSystemTime(new Date('2026-05-02T08:00:00.000Z'));
  events = [];
  db.setMutationListener((event) => events.push(event));
  wrote = vi.spyOn(db.knowledge, 'wrote');
}

describe('a write of only state or links', () => {
  let proxy: string;
  let login: string;

  beforeEach(() => {
    login = create('Keycloak');
    proxy = create('Caddy', { metadata: { owner: 'ops', nested: { a: [1, null] } } });
    db.updateStash(proxy, { files: [file('v2')] });
    db.updateStash(proxy, { files: [file('v3')] });
    watch();
  });

  // Both doors: the route calls the one, an agent tool may come through the other.
  const doors = {
    setStashNotes: (input: object) => db.setStashNotes(proxy, input, 'mcp')!.stash,
    updateStash: (input: object) => db.updateStash(proxy, input, 'mcp')!,
  };

  it.each(Object.entries(doors))('%s: state changes one column', (_name, write) => {
    const before = dumpWithout('stashes');
    const row = db.knowledge.db.prepare('SELECT * FROM stashes WHERE id = ?').get(proxy) as object;
    const others = column('SELECT metadata FROM stashes WHERE id <> ?', proxy);

    const stash = write({ state: '  Runs on 2.11.9.\n' });

    expect(stash).toMatchObject({ version: 3, updated_at: '2026-05-01T08:00:00.000Z' });
    expect(stash.state).toBe('Runs on 2.11.9.');
    // Everything else, search index, versions and file dates included.
    expect(dumpWithout('stashes')).toEqual(before);
    expect(db.knowledge.db.prepare('SELECT * FROM stashes WHERE id = ?').get(proxy)).toEqual({
      ...row,
      metadata: '{"owner":"ops","nested":{"a":[1,null]},"state":"Runs on 2.11.9."}',
      state_written: 'Runs on 2.11.9.',
    });
    expect(column('SELECT metadata FROM stashes WHERE id <> ?', proxy)).toEqual(others);
    expect(events).toEqual([{ action: 'update', stashId: proxy, name: 'Caddy' }]);
    expect(wrote).not.toHaveBeenCalled();
  });

  it.each(Object.entries(doors))('%s: links change one table', (_name, write) => {
    const before = dumpWithout('stash_links');

    const stash = write({ links: [{ to: login, as: 'see' }] });

    expect(stash).toMatchObject({ version: 3, updated_at: '2026-05-01T08:00:00.000Z' });
    expect(stash.links).toEqual([{ to: login, as: 'see', name: 'Keycloak' }]);
    expect(dumpWithout('stash_links')).toEqual(before);
    expect(db.knowledge.db.prepare('SELECT * FROM stash_links').all()).toEqual([
      {
        stash_id: proxy,
        target_id: login,
        kind: 'see',
        created_by: 'mcp',
        created_at: '2026-05-02T08:00:00.000Z',
      },
    ]);
    expect(events).toEqual([{ action: 'update', stashId: proxy, name: 'Caddy' }]);
    expect(wrote).not.toHaveBeenCalled();
  });

  it('names what changed, for the access log', () => {
    const links = [{ to: login, as: 'see' as const }];
    const changed = (input: object) => db.setStashNotes(proxy, input)!.changed;
    expect(changed({ links })).toBe('links');
    expect(changed({ state: 'a', links })).toBe('state');
    expect(changed({ state: 'a', links: [] })).toBe('links');
    expect(changed({ state: 'b', links })).toBe('state');
    expect(events).toHaveLength(4);
  });

  it('does nothing when both are stored already', () => {
    const notes = { state: 'Runs.', links: [{ to: login, as: 'see' as const }] };
    db.setStashNotes(proxy, notes);
    events.length = 0;
    const before = dump(db.knowledge.db);
    vi.setSystemTime(new Date('2026-05-03T08:00:00.000Z'));
    expect(db.setStashNotes(proxy, notes)!.changed).toBeNull();
    expect(db.setStashNotes(proxy, { state: ' Runs. ' })!.changed).toBeNull();
    expect(db.setStashNotes(login, { state: '', links: [] })!.changed).toBeNull();
    expect(dump(db.knowledge.db)).toEqual(before);
    expect(events).toEqual([]);
  });

  it("removes the state with '', and only that key", () => {
    db.setStashNotes(proxy, { state: 'Runs.' });
    const { stash, changed } = db.setStashNotes(proxy, { state: '' })!;
    expect(changed).toBe('state');
    expect(stash).not.toHaveProperty('state');
    expect(stash.metadata).toEqual({ owner: 'ops', nested: { a: [1, null] } });
  });

  it('flips the flags in the same step, with one event', () => {
    const input = { state: 'Moved.', archived: true, backup_enabled: false };
    const { stash } = db.setStashNotes(proxy, input)!;
    expect(stash).toMatchObject({ ...input, version: 3 });
    expect(events).toHaveLength(1);
  });

  it('stores nothing when a link does not fit', () => {
    const before = dump(db.knowledge.db);
    const write = () =>
      db.setStashNotes(proxy, {
        state: 'Moved.',
        archived: true,
        links: [
          { to: login, as: 'see' },
          { to: 'nope', as: 'see' },
        ],
      });
    expect(write).toThrow('Link target "nope" not found.');
    expect(dump(db.knowledge.db)).toEqual(before);
    expect(events).toEqual([]);
  });

  it('answers null for an unknown stash', () => {
    expect(db.setStashNotes('nope', { state: 'x' })).toBeNull();
    expect(db.updateStash('nope', { state: 'x' })).toBeNull();
    expect(events).toEqual([]);
  });
});

describe('state and links beside content', () => {
  it('go into the same version and the same event', () => {
    const login = create('Keycloak');
    const proxy = create('Caddy', { metadata: { owner: 'ops' }, state: 'Runs on 1.' });
    watch();
    const links = [{ to: login, as: 'part_of' as const }];
    const input = { files: [file('new')], state: 'Runs on 2.', links };
    const stash = db.updateStash(proxy, input, 'mcp')!;
    expect(column('SELECT created_by FROM stash_links')).toEqual(['mcp']);
    expect(stash).toMatchObject({
      version: 2,
      state: 'Runs on 2.',
      updated_at: '2026-05-02T08:00:00.000Z',
    });
    expect(stash.links).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(wrote).toHaveBeenCalledTimes(1);
    expect(db.getStashVersion(proxy, 1)!.metadata).toEqual({ owner: 'ops', state: 'Runs on 1.' });

    db.updateStash(proxy, { files: [file('newer')], state: 'Runs on 3.' });
    const summary = column('SELECT change_summary FROM stash_versions WHERE version = 2');
    expect(JSON.parse(summary[0] as string)).toEqual({ files: true, metadata: true });
  });

  it('an equal state is no change of the metadata', () => {
    const id = create('Caddy', { state: 'Runs.' });
    db.updateStash(id, { name: 'Caddy 2' });
    db.updateStash(id, { name: 'Caddy 3', state: 'Runs.' });
    const summary = column('SELECT change_summary FROM stash_versions WHERE version = 2');
    expect(JSON.parse(summary[0] as string)).toEqual({ name: true });
  });

  it('metadata replaces the whole object but the state; a state beside it wins', () => {
    const id = create('Caddy', { metadata: { a: 1 }, state: 'One.' });
    const kept = db.updateStash(id, { metadata: { b: 2 } })!;
    expect(kept).toMatchObject({ version: 2, state: 'One.' });
    expect(kept.metadata).toEqual({ b: 2, state: 'One.' });
    // It is still a state: another one makes no version.
    expect(db.setStashNotes(id, { state: 'One, later.' })).toMatchObject({ changed: 'state' });
    expect(db.updateStash(id, { metadata: {}, state: '' })!.metadata).toEqual({});
    const both = db.updateStash(id, { metadata: { c: 3, state: 'Two.' }, state: 'Three.' })!;
    expect(both.metadata).toEqual({ c: 3, state: 'Three.' });
    const removed = db.updateStash(id, { metadata: { c: 3, state: 'Four.' }, state: '' })!;
    expect(removed.metadata).toEqual({ c: 3 });
  });

  it('metadata with a state key says itself what becomes of it', () => {
    const id = create('Caddy', { state: 'One.' });
    expect(db.updateStash(id, { metadata: { state: 'mine' } })!.metadata).toEqual({
      state: 'mine',
    });
    // That one is the user's own and goes with the metadata, as every field does.
    expect(db.updateStash(id, { metadata: { b: 2 } })!.metadata).toEqual({ b: 2 });
    const other = create('Keycloak', { metadata: { state: { phase: 3 } } });
    expect(db.updateStash(other, { metadata: { b: 2 } })!.metadata).toEqual({ b: 2 });
  });

  it('a bad link stores nothing of a create or an update', () => {
    const id = create('Caddy');
    watch();
    const before = dump(db.knowledge.db);
    const links = [{ to: 'nope', as: 'see' as const }];
    expect(() => db.createStash({ name: 'x', files: [file('x')], links })).toThrow(/"nope"/);
    expect(() => db.updateStash(id, { name: 'x', links })).toThrow(/"nope"/);
    expect(dump(db.knowledge.db)).toEqual(before);
    expect(events).toEqual([]);
    expect(wrote).not.toHaveBeenCalled();
  });

  it('a create takes both, by the given author', () => {
    const login = create('Keycloak');
    const links = [{ to: login.slice(0, 8), as: 'see' as const }];
    const stash = db.createStash({ files: [file('x')], state: 'New.', links }, 'mcp');
    expect(stash.links).toEqual([{ to: login, as: 'see', name: 'Keycloak' }]);
    expect(stash).toEqual(db.getStash(stash.id));
    expect(db.getStashMeta(stash.id)).toMatchObject({ state: 'New.', links: stash.links });
    expect(column('SELECT created_by FROM stash_links')).toEqual(['mcp']);
  });

  it('an update without any field makes no version', () => {
    const id = create('Caddy');
    watch();
    const before = dump(db.knowledge.db);
    expect(db.updateStash(id, {})).toEqual(db.getStash(id));
    expect(dump(db.knowledge.db)).toEqual(before);
    expect(events).toEqual([]);
  });

  it('a restore brings back the state of that version and leaves the links', () => {
    const login = create('Keycloak');
    const id = create('Caddy', { state: 'One.' });
    db.updateStash(id, { files: [file('two')], state: 'Two.', links: [{ to: login, as: 'see' }] });
    const restored = db.restoreStashVersion(id, 1, 'ui')!;
    expect(restored).toMatchObject({ version: 3, state: 'One.' });
    expect(restored.links).toHaveLength(1);
  });

  it('a restore of a version without a state leaves none', () => {
    const id = create('Caddy', { metadata: { owner: 'ops' } });
    db.updateStash(id, { files: [file('two')], state: 'Two.' });
    const restored = db.restoreStashVersion(id, 1, 'ui')!;
    expect(restored).not.toHaveProperty('state');
    expect(restored.metadata).toEqual({ owner: 'ops' });
  });
});

describe('a state written while version 1 is live', () => {
  it('is what a restore of version 1 brings back', () => {
    const other = create('Keycloak', { state: 'Same start.' });
    const id = create('Caddy', { metadata: { owner: 'ops' }, state: 'Same start.' });
    const before = dumpWithout('stashes', 'stash_versions');
    db.setStashNotes(id, { state: 'One.' });
    expect(dumpWithout('stashes', 'stash_versions')).toEqual(before);
    expect(db.getStashVersion(other, 1)!.metadata).toEqual({ state: 'Same start.' });

    db.updateStash(id, { files: [file('two')], state: 'Two.' });
    db.setStashNotes(id, { state: 'Two, later.' });
    expect(db.getStashVersion(id, 1)!.metadata).toEqual({ owner: 'ops', state: 'One.' });
    expect(db.restoreStashVersion(id, 1)!).toMatchObject({ version: 3, state: 'One.' });
    expect(db.getStashVersion(id, 2)!.metadata).toEqual({ owner: 'ops', state: 'Two, later.' });
  });
});

describe("a user's own text in metadata.state", () => {
  const long = 'Waits for the new disk. '.repeat(40);

  it.each([
    ['a text', 'active', 'Runs.'],
    ['a text that is removed', 'active', ''],
    ['one longer than a state can be', long, 'Runs.'],
    ['one with space around it', ' active ', 'Runs.'],
    ['a blank one', '  ', 'Runs.'],
    ['null', null, 'Runs.'],
  ])('stays in the history: %s', (_what, own, state) => {
    const metadata = { state: own, owner: 'ops' };
    const later = create('B');
    db.updateStash(later, { metadata });
    for (const id of [create('A', { metadata }), later]) {
      const { version } = db.getStash(id)!;
      expect(db.setStashNotes(id, { state })).toMatchObject({
        changed: 'update',
        stash: { version: version + 1 },
      });
      expect(db.getStash(id)!.metadata).toEqual({ owner: 'ops', ...(state && { state }) });
      expect(db.getStashVersion(id, version)!.metadata).toEqual(metadata);
      // From here on it is a state.
      expect(db.setStashNotes(id, { state: 'Moved.' })!.stash.version).toBe(version + 1);
      expect(db.setStashNotes(id, { state: '' })!.stash.version).toBe(version + 1);
    }
  });

  it('is told from a state after other writes as well', () => {
    const id = create('Caddy', { state: 'One.' });
    db.updateStash(id, { metadata: { owner: 'ops', state: 'One.' } });
    expect(db.setStashNotes(id, { state: 'Two.' })).toMatchObject({ changed: 'state' });
    db.updateStash(id, { name: 'Caddy 2', state: 'Three.' });
    expect(db.setStashNotes(id, { state: 'Four.' })).toMatchObject({ changed: 'state' });
    db.updateStash(id, { metadata: { state: 'mine' } });
    expect(db.setStashNotes(id, { state: 'Five.' })).toMatchObject({ changed: 'update' });
    expect(db.getStashVersion(id, 4)!.metadata).toEqual({ state: 'mine' });
  });

  it('is still told from a state after export and import', () => {
    const own = create('Own', { metadata: { state: 'mine' } });
    const written = create('Written', { state: 'Runs.' });
    db.updateStash(written, { files: [] });
    const data = db.exportAllData();
    const [row] = data.stashes;
    expect(ImportStashRowSchema.safeParse(row).success).toBe(true);
    expect(ImportStashRowSchema.safeParse({ ...row, state_written: {} }).success).toBe(false);
    db.importAllData(data);
    // The date a file went included.
    expect(db.exportAllData().stashes).toEqual(data.stashes);
    expect(db.setStashNotes(own, { state: 'x' })).toMatchObject({ changed: 'update' });
    expect(db.setStashNotes(written, { state: 'x' })).toMatchObject({ changed: 'state' });
  });
});

describe("a user's own metadata.state that is no text", () => {
  const own = { state: { phase: 3 }, owner: 'ops' };

  it('stays in the history when a state takes its place', () => {
    const login = create('Keycloak');
    const id = create('Caddy', { metadata: own });
    watch();
    const input = { state: 'Runs.', archived: true, links: [{ to: login, as: 'see' as const }] };
    const { stash, changed } = db.setStashNotes(id, input, 'mcp')!;
    // Its line in the access log tells who wrote version 2, so it is an update.
    expect(changed).toBe('update');
    expect(stash).toMatchObject({ version: 2, state: 'Runs.', archived: true });
    expect(stash.metadata).toEqual({ state: 'Runs.', owner: 'ops' });
    expect(db.getStashVersion(id, 1)!.metadata).toEqual(own);
    expect(column('SELECT created_by FROM stash_links')).toEqual(['mcp']);
    expect(events).toEqual([{ action: 'update', stashId: id, name: 'Caddy' }]);
    expect(wrote).toHaveBeenCalledTimes(1);

    expect(db.setStashNotes(id, { state: 'Moved.' })).toMatchObject({
      changed: 'state',
      stash: { version: 2 },
    });
  });

  it('does so in a later version and through the other door as well', () => {
    const id = create('Caddy');
    db.updateStash(id, { metadata: own });
    expect(db.updateStash(id, { state: 'Runs.' }, 'mcp')).toMatchObject({ version: 3 });
    expect(db.getStashVersion(id, 2)).toMatchObject({ metadata: own, created_by: 'mcp' });
  });

  it("is left alone by '', links and flags", () => {
    const id = create('Caddy', { metadata: own });
    expect(db.setStashNotes(id, { state: ' ', links: [], archived: true })).toMatchObject({
      changed: null,
      stash: { version: 1, metadata: own },
    });
  });
});

describe('a stash without state and links', () => {
  it('reads as before', () => {
    const id = create('Caddy', { metadata: { state: { on: true } } });
    for (const stash of [db.getStash(id)!, db.getStashMeta(id)!]) {
      expect(stash).not.toHaveProperty('state');
      expect(stash).not.toHaveProperty('links');
      expect(stash.metadata).toEqual({ state: { on: true } });
    }
  });

  it('has one when its metadata says so, without the space around it', () => {
    const id = create('Caddy', { metadata: { state: ' Runs.\n' } });
    expect(db.getStash(id)!.state).toBe('Runs.');
    expect(db.updateStash(id, { metadata: { state: ' \n' } })).not.toHaveProperty('state');
  });
});

describe('links', () => {
  it('are a set: what stays keeps its date and author', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((name) => create(name));
    const id = create('Hub');
    db.setStashNotes(
      id,
      {
        links: [
          { to: a, as: 'see' },
          { to: b, as: 'see' },
        ],
      },
      'api',
    );
    watch();
    db.setStashNotes(
      id,
      {
        links: [
          { to: b, as: 'part_of' },
          { to: a, as: 'see' },
          { to: c, as: 'see' },
        ],
      },
      'mcp',
    );
    const rows = db.knowledge.db
      .prepare(
        'SELECT target_id, kind, created_by, substr(created_at, 1, 10) FROM stash_links ORDER BY created_at, kind',
      )
      .raw()
      .all();
    expect(rows).toEqual([
      [a, 'see', 'api', '2026-05-01'],
      [b, 'part_of', 'mcp', '2026-05-02'],
      [c, 'see', 'mcp', '2026-05-02'],
    ]);
    db.setStashNotes(id, { links: [] });
    expect(db.getStash(id)).not.toHaveProperty('links');
  });

  it('refuse a target that does not fit, in words for the caller', () => {
    const id = create('Hub');
    const a = create('A');
    const failure = (links: { to: string; as: 'see' | 'part_of' }[]) => {
      try {
        db.setStashNotes(id, { links });
      } catch (err) {
        return isLinkError(err) && err.message;
      }
      return undefined;
    };
    expect(failure([{ to: id.slice(0, 8), as: 'see' }])).toMatch(/cannot link to itself/);
    expect(
      failure([
        { to: a, as: 'see' },
        { to: a.slice(0, 8), as: 'part_of' },
      ]),
    ).toMatch(/Two links to the same stash/);
    db.importAllData({
      stashes: [
        'abcdef12-0000-4000-8000-000000000001',
        'abcdef12-0000-4000-8000-000000000002',
        id,
      ].map((x) => ({
        id: x,
        name: '',
        description: '',
        tags: '[]',
        metadata: '{}',
        created_at: '',
        updated_at: '',
      })),
      stash_files: [],
    });
    expect(failure([{ to: 'abcdef12', as: 'see' }])).toMatch(/ambiguous/);
    // Twice the same link is one link.
    const to = 'abcdef12-0000-4000-8000-000000000001';
    expect(
      failure([
        { to, as: 'see' },
        { to, as: 'see' },
      ]),
    ).toBeUndefined();
    expect(db.getStash(id)!.links).toHaveLength(1);
  });

  it('replace no stash that replaces this one, directly or through others', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((name) => create(name));
    const replace = (id: string, to: string) =>
      db.setStashNotes(id, { links: [{ to, as: 'replaces' }] }, 'mcp');
    replace(a, b);
    expect(() => replace(b, a)).toThrow(
      `"A" (${a}) already replaces this stash, directly or through others`,
    );
    replace(b, c);
    expect(() => replace(c, a)).toThrow(/^"A" /);
    expect(() => db.updateStash(c, { name: 'x', links: [{ to: b, as: 'replaces' }] })).toThrow(
      /^"B" /,
    );
    expect(db.getStash(c)).toMatchObject({ name: 'C', version: 1 });
    expect(db.getStash(c)).not.toHaveProperty('links');

    // Another kind is no circle, and one that is stored already (by an older server) stays.
    db.setStashNotes(c, { links: [{ to: a, as: 'see' }] });
    db.knowledge.db.prepare("UPDATE stash_links SET kind = 'replaces'").run();
    const again = [
      { to: a, as: 'replaces' as const },
      { to: b, as: 'see' as const },
    ];
    expect(db.setStashNotes(c, { links: again })!.stash.links).toHaveLength(2);
  });

  it('go with either stash', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((name) => create(name));
    db.setStashNotes(a, { links: [{ to: b, as: 'see' }] });
    db.setStashNotes(b, { links: [{ to: c, as: 'see' }] });
    db.setStashNotes(c, { links: [{ to: a, as: 'see' }] });
    db.deleteStash(b);
    expect(column('SELECT stash_id FROM stash_links')).toEqual([c]);
  });
});

describe('validation', () => {
  const update = (input: object) => UpdateStashSchema.safeParse(input);

  it('takes a trimmed state of up to 500 characters', () => {
    expect(update({ state: ` ${'x'.repeat(500)} ` }).data).toEqual({ state: 'x'.repeat(500) });
    expect(update({ state: '' }).data).toEqual({ state: '' });
    expect(update({ state: 'x'.repeat(501) }).success).toBe(false);
    expect(update({ state: null }).success).toBe(false);
  });

  it('takes up to 20 links of the three kinds', () => {
    const link = { to: 'abcdef12', as: 'see' };
    expect(update({ links: Array(20).fill(link) }).success).toBe(true);
    expect(update({ links: Array(21).fill(link) }).success).toBe(false);
    expect(update({ links: [{ ...link, as: 'likes' }] }).success).toBe(false);
    expect(update({ links: [{ as: 'see' }] }).success).toBe(false);
    expect(update({ links: [{ ...link, to: '' }] }).success).toBe(false);
  });

  it('is the same for a create', () => {
    const files = [file('x')];
    const parsed = CreateStashSchema.parse({ files, state: 'New.', links: [] });
    expect(parsed).toEqual({ files, state: 'New.', links: [] });
    expect(CreateStashSchema.safeParse({ files, state: 'x'.repeat(501) }).success).toBe(false);
  });
});
