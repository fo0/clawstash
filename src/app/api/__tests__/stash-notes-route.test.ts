import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, PATCH } from '@/app/api/stashes/[id]/route';
import { GET as GET_VERSIONS } from '@/app/api/stashes/[id]/versions/route';
import { POST } from '@/app/api/stashes/route';
import { getDb } from '@/server/singleton';
import type { StashMutationEvent } from '@/server/db';

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});

// Open mode, whatever the shell exports: the handlers are under test, not auth.
vi.stubEnv('ADMIN_PASSWORD', '');

const request = (path: string, method = 'GET', body?: unknown) =>
  new NextRequest(`http://localhost:3000/api/stashes${path}`, {
    method,
    headers: { 'x-access-source': 'ui' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
const at = (id: string) => ({ params: Promise.resolve({ id }) });

const post = (body: object) =>
  POST(request('', 'POST', { files: [{ filename: 'a.md', content: 'x' }], ...body }));
const patch = (id: string, body: object) => PATCH(request(`/${id}`, 'PATCH', body), at(id));
const actions = (id: string) =>
  getDb()
    .getAccessLog(id)
    .map(({ action }) => action);

const NOBODY = 'ffffffff-1111-4111-8111-111111111111';
let id: string;
let target: string;
let events: StashMutationEvent[];

beforeEach(() => {
  const db = getDb();
  db.setMutationListener(null);
  for (const old of db.listStashes({ limit: 1000 }).stashes) db.deleteStash(old.id);
  id = db.createStash({ name: 'Proxy', files: [{ filename: 'a.md', content: 'x' }] }).id;
  target = db.createStash({ name: 'Target', files: [{ filename: 'a.md', content: 'y' }] }).id;
  events = [];
  db.setMutationListener((event) => events.push(event));
});

describe('PATCH /api/stashes/:id with state and links', () => {
  it('stores them without a new version and logs what changed', async () => {
    const before = getDb().getStash(id)!;
    const res = await patch(id, { state: 'Runs since July.' });
    expect(res.status).toBe(200);
    const stash = await res.json();
    expect(stash).toEqual({
      ...before,
      metadata: { state: 'Runs since July.' },
      state: 'Runs since July.',
    });
    expect(actions(id)).toEqual(['state']);

    const linked = await (
      await patch(id, { links: [{ to: target.slice(0, 8), as: 'see' }] })
    ).json();
    expect(linked.links).toEqual([{ to: target, as: 'see', name: 'Target' }]);
    expect(linked.version).toBe(1);
    expect(linked).not.toHaveProperty('related');
    expect(linked).not.toHaveProperty('check');
    expect(actions(id).sort()).toEqual(['links', 'state']);
    expect(events.map(({ action }) => action)).toEqual(['update', 'update']);

    expect(await (await GET(request(`/${id}`), at(id))).json()).toEqual(linked);
  });

  it('logs nothing and fires nothing when both are stored already', async () => {
    const body = { state: 'Runs.', links: [{ to: target, as: 'part_of' }] };
    await patch(id, body);
    expect(actions(id)).toEqual(['state']);
    events.length = 0;
    expect((await patch(id, body)).status).toBe(200);
    expect(actions(id)).toEqual(['state']);
    expect(events).toEqual([]);
  });

  it('makes no version of a PATCH without any field', async () => {
    const before = getDb().getStash(id)!;
    const res = await patch(id, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(before);
    expect(getDb().getStash(id)).toEqual(before);
    expect(actions(id)).toEqual([]);
    expect(events).toEqual([]);
    expect((await patch(NOBODY, {})).status).toBe(404);
  });

  it('takes both away again', async () => {
    await patch(id, { state: 'Runs.', links: [{ to: target, as: 'see' }] });
    const stash = await (await patch(id, { state: '', links: [] })).json();
    expect(stash).not.toHaveProperty('state');
    expect(stash).not.toHaveProperty('links');
    expect(stash).toMatchObject({ metadata: {}, version: 1 });
  });

  it('logs a flag sent along on its own line, and only that when nothing else changed', async () => {
    await patch(id, { state: 'Runs.', archived: true });
    expect(actions(id).sort()).toEqual(['archive', 'state']);
    await patch(id, { state: 'Runs.', archived: false });
    expect(actions(id).sort()).toEqual(['archive', 'state', 'unarchive']);
  });

  it('writes one version together with content and answers with what belongs to it', async () => {
    const res = await patch(id, {
      name: 'Reverse Proxy',
      state: 'Runs.',
      links: [{ to: target, as: 'part_of' }],
    });
    const stash = await res.json();
    expect(stash).toMatchObject({ version: 2, state: 'Runs.', check: [] });
    expect(stash.related).toMatchObject([{ id: target, why: 'part of', by: 'agent' }]);
    expect(actions(id)).toEqual(['update']);
  });

  it('leaves the author of version 2 to the write that made it', async () => {
    await patch(id, { state: 'Runs.' });
    getDb().logAccess(id, 'mcp', 'read');
    await patch(id, { name: 'Second' });
    const versions = await (await GET_VERSIONS(request(`/${id}/versions`), at(id))).json();
    expect(versions[0]).toMatchObject({
      version: 2,
      written_by: 'ui',
      started_at: expect.any(String),
    });
  });

  it.each([{ open: 2 }, 'open'])('logs an update where the state replaces %j', async (own) => {
    await patch(id, { metadata: { state: own } });
    const stash = await (await patch(id, { state: 'Runs.' })).json();
    expect(stash).toMatchObject({ version: 3, state: 'Runs.', related: [], check: [] });
    expect(actions(id)).toEqual(['update', 'update']);
  });

  it('answers a link that does not fit with a 400 that names it, and stores nothing', async () => {
    const cases: [object[], string][] = [
      [[{ to: NOBODY, as: 'see' }], NOBODY],
      [[{ to: id, as: 'see' }], 'itself'],
      [
        [
          { to: target, as: 'see' },
          { to: target, as: 'replaces' },
        ],
        'keep one',
      ],
      [[{ to: target, as: 'likes' }], 'links[0].as'],
      [Array.from({ length: 21 }, () => ({ to: target, as: 'see' })), 'links'],
    ];
    for (const [links, message] of cases) {
      for (const body of [{ links }, { links, state: 'Runs.' }, { links, name: 'Other' }]) {
        const res = await patch(id, body);
        expect(res.status).toBe(400);
        expect((await res.json()).error).toContain(message);
      }
    }
    expect(getDb().getStash(id)).toMatchObject({ name: 'Proxy', version: 1, metadata: {} });
    expect(actions(id)).toEqual([]);
    expect(events).toEqual([]);
  });

  it('refuses a state that is too long and an unknown stash', async () => {
    expect((await patch(id, { state: 'x'.repeat(501) })).status).toBe(400);
    expect((await patch(id, { state: 'x'.repeat(500) })).status).toBe(200);
    expect((await patch(NOBODY, { state: 'x' })).status).toBe(404);
  });
});

describe('POST /api/stashes with state and links', () => {
  it('stores them and answers with what belongs to the new stash', async () => {
    const res = await post({ state: 'Runs.', links: [{ to: target, as: 'replaces' }] });
    expect(res.status).toBe(201);
    const stash = await res.json();
    expect(stash).toMatchObject({
      version: 1,
      state: 'Runs.',
      links: [{ to: target, as: 'replaces', name: 'Target' }],
      related: [{ id: target, why: 'replaces', ended: true }],
      check: [],
    });
    expect(actions(stash.id)).toEqual(['create']);
    expect(getDb().exportAllData().stash_links).toMatchObject([{ created_by: 'ui' }]);
  });

  it('creates nothing when a link does not fit', async () => {
    const { total } = getDb().listStashes();
    const res = await post({ links: [{ to: 'ffffffff', as: 'see' }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('ffffffff');
    expect(getDb().listStashes().total).toBe(total);
  });
});
