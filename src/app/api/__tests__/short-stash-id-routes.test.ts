import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getDb } from '@/server/singleton';
import { DELETE, GET, PATCH } from '@/app/api/stashes/[id]/route';
import { GET as GET_LOG } from '@/app/api/stashes/[id]/access-log/route';
import { GET as GET_RAW } from '@/app/api/stashes/[id]/files/[filename]/raw/route';
import { GET as GET_VERSIONS } from '@/app/api/stashes/[id]/versions/route';
import { GET as GET_DIFF } from '@/app/api/stashes/[id]/versions/diff/route';
import { GET as GET_VERSION } from '@/app/api/stashes/[id]/versions/[version]/route';
import { POST as RESTORE } from '@/app/api/stashes/[id]/versions/[version]/restore/route';
import { GET as GET_BACKUP_LOG } from '@/app/api/backup/log/route';
import { GET as GET_BACKUP_STATUS } from '@/app/api/backup/status/route';
import { POST as SYNC } from '@/app/api/backup/sync/route';

const { triggerManual } = vi.hoisted(() => ({ triggerManual: vi.fn() }));

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});
vi.mock('@/server/backup/backup-scheduler', () => ({
  getBackupScheduler: () => ({ triggerManual }),
}));

// Open mode, whatever the shell exports: the handlers are under test, not auth.
vi.stubEnv('ADMIN_PASSWORD', '');

const TWIN_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const TWIN_B = 'aaaaaaaa-2222-4222-8222-222222222222';
const ALONE = 'bbbbbbbb-3333-4333-8333-333333333333';
/** Not in the store any more, but still known to the backup. */
const GONE = 'dddddddd-4444-4444-8444-444444444444';

const req = (path: string, method = 'GET', body?: unknown) =>
  new NextRequest(`http://localhost:3000/api${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** Every route below /api/stashes/:id, called with the ID as the URL carries it. */
const STASH_ROUTES: Record<string, (id: string) => Promise<Response>> = {
  read: (id) => GET(req(`/stashes/${id}`), { params: Promise.resolve({ id }) }),
  update: (id) =>
    PATCH(req(`/stashes/${id}`, 'PATCH', { name: 'Renamed' }), {
      params: Promise.resolve({ id }),
    }),
  archive: (id) =>
    PATCH(req(`/stashes/${id}`, 'PATCH', { archived: true }), { params: Promise.resolve({ id }) }),
  accessLog: (id) => GET_LOG(req(`/stashes/${id}/access-log`), { params: Promise.resolve({ id }) }),
  raw: (id) =>
    GET_RAW(req(`/stashes/${id}/files/a.md/raw`), {
      params: Promise.resolve({ id, filename: 'a.md' }),
    }),
  versions: (id) =>
    GET_VERSIONS(req(`/stashes/${id}/versions`), { params: Promise.resolve({ id }) }),
  version: (id) =>
    GET_VERSION(req(`/stashes/${id}/versions/1`), {
      params: Promise.resolve({ id, version: '1' }),
    }),
  diff: (id) =>
    GET_DIFF(req(`/stashes/${id}/versions/diff?v1=1&v2=2`), { params: Promise.resolve({ id }) }),
  restore: (id) =>
    RESTORE(req(`/stashes/${id}/versions/1/restore`, 'POST'), {
      params: Promise.resolve({ id, version: '1' }),
    }),
  delete: (id) => DELETE(req(`/stashes/${id}`, 'DELETE'), { params: Promise.resolve({ id }) }),
};

beforeEach(() => {
  triggerManual.mockReset().mockResolvedValue({ status: 'ok' });
  const at = '2026-01-02T00:00:00.000Z';
  const ids = [TWIN_A, TWIN_B, ALONE];
  getDb().importAllData({
    stashes: ids.map((id) => ({
      id,
      name: 'Before',
      description: '',
      tags: '[]',
      metadata: '{}',
      created_at: at,
      updated_at: at,
    })),
    stash_files: ids.map((id) => ({
      id: `file-${id}`,
      stash_id: id,
      filename: 'a.md',
      content: 'hi',
      language: 'markdown',
      sort_order: 0,
    })),
    stash_versions: [],
    stash_version_files: [],
  });
  getDb().updateStash(ALONE, { name: 'Second version' });
});

describe('short stash IDs on /api/stashes/:id', () => {
  it('every route takes one and the logs carry the full ID', async () => {
    for (const [name, call] of Object.entries(STASH_ROUTES)) {
      if (name === 'delete') continue;
      const res = await call('bbbbbbbb');
      expect(res.status, name).toBe(200);
    }
    const actions = getDb()
      .getAccessLog(ALONE)
      .map((e) => e.action);
    expect(actions.sort()).toEqual([
      'archive',
      'read',
      'read_file:a.md',
      'read_version:1',
      'read_version_diff:1..2',
      'read_versions',
      'restore_version:1',
      'update',
    ]);

    expect((await STASH_ROUTES.delete('bbbbbbbb')).status).toBe(204);
    expect(getDb().stashExists(ALONE)).toBe(false);
    expect(getDb().getDeletionAudit()[0].stash_id).toBe(ALONE);
  });

  it('answers with the full ID', async () => {
    const body = (await (await STASH_ROUTES.read('bbbbbbbb')).json()) as { id: string };
    expect(body.id).toBe(ALONE);
  });

  it('refuses an ambiguous one with a 400 that says so', async () => {
    for (const [name, call] of Object.entries(STASH_ROUTES)) {
      const res = await call('aaaaaaaa');
      expect(res.status, name).toBe(400);
      expect(((await res.json()) as { error: string }).error).toContain('ambiguous');
    }
    expect(getDb().listStashes().total).toBe(3);
  });

  it('answers 404 for an unknown or too short one, as before', async () => {
    for (const [name, call] of Object.entries(STASH_ROUTES)) {
      for (const id of ['cccccccc', 'bbbb', 'bbbbbbb%']) {
        const res = await call(id);
        expect(res.status, `${name} ${id}`).toBe(404);
        expect(await res.json()).toEqual({
          error: name === 'restore' ? 'Stash or version not found' : 'Stash not found',
        });
      }
    }
  });
});

describe('short stash IDs on /api/backup', () => {
  beforeEach(() => {
    const db = getDb();
    for (const id of [ALONE, GONE]) {
      db.markBackupPending(id, 'n');
      db.insertBackupLogEntries([
        {
          run_id: 'run',
          stash_id: id,
          stash_name: 'n',
          trigger: 'manual',
          status: 'success',
          action: null,
          message: 'ok',
          commit_sha: null,
          started_at: '2026-01-02T00:00:00.000Z',
          finished_at: '2026-01-02T00:00:00.000Z',
        },
      ]);
    }
  });

  const sync = (stashId?: string) => SYNC(req('/backup/sync', 'POST', { stashId }));
  const status = (id: string) => GET_BACKUP_STATUS(req(`/backup/status?stashId=${id}`));
  const log = (id: string) => GET_BACKUP_LOG(req(`/backup/log?stashId=${id}`));

  it('hands the full ID to the backup run', async () => {
    expect((await sync('bbbbbbbb')).status).toBe(200);
    expect(triggerManual).toHaveBeenLastCalledWith({ stashIds: [ALONE], force: undefined });
    await sync();
    expect(triggerManual).toHaveBeenLastCalledWith({ stashIds: undefined, force: undefined });
  });

  it('still knows a deleted stash by its full ID', async () => {
    expect((await sync(GONE)).status).toBe(200);
    expect(triggerManual).toHaveBeenLastCalledWith({ stashIds: [GONE], force: undefined });
    expect((await (await status(GONE)).json()).states).toHaveLength(1);
    expect((await (await log(GONE)).json()).entries.length).toBeGreaterThan(0);
  });

  it('filters state and log by a short ID', async () => {
    const { states } = await (await status('bbbbbbbb')).json();
    expect(states.map((s: { stash_id: string }) => s.stash_id)).toEqual([ALONE]);
    const { entries } = await (await log('bbbbbbbb')).json();
    expect(entries.length).toBeGreaterThan(0);
    expect(new Set(entries.map((e: { stash_id: string }) => e.stash_id))).toEqual(new Set([ALONE]));
  });

  it('refuses an ambiguous ID and a sync of an unknown one', async () => {
    for (const res of [await sync('aaaaaaaa'), await status('aaaaaaaa'), await log('aaaaaaaa')]) {
      expect(res.status).toBe(400);
    }
    expect((await sync('cccccccc')).status).toBe(404);
    expect(triggerManual).not.toHaveBeenCalled();
  });
});

describe('without a token', () => {
  beforeEach(() => vi.stubEnv('ADMIN_PASSWORD', 'correct horse battery staple'));
  afterEach(() => vi.stubEnv('ADMIN_PASSWORD', ''));

  it('no route tells whether a stash exists', async () => {
    const routes: Record<string, (id: string) => Promise<Response>> = {
      ...STASH_ROUTES,
      backupSync: (id) => SYNC(req('/backup/sync', 'POST', { stashId: id })),
      backupStatus: (id) => GET_BACKUP_STATUS(req(`/backup/status?stashId=${id}`)),
      backupLog: (id) => GET_BACKUP_LOG(req(`/backup/log?stashId=${id}`)),
    };
    for (const [name, call] of Object.entries(routes)) {
      for (const id of [ALONE, 'bbbbbbbb', 'aaaaaaaa', 'cccccccc']) {
        expect((await call(id)).status, `${name} ${id}`).toBe(401);
      }
    }
    expect(getDb().listStashes().total).toBe(3);
    expect(triggerManual).not.toHaveBeenCalled();
  });
});
