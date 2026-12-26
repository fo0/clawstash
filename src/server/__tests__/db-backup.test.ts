import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { ClawStashDB, type StashMutationEvent } from '../db';

let db: ClawStashDB;

function rawDb(): Database.Database {
  return (db as unknown as { db: Database.Database }).db;
}

beforeEach(() => {
  db = new ClawStashDB(':memory:');
});

afterEach(() => {
  db.close();
});

describe('backup_enabled column', () => {
  it('defaults to enabled on create and round-trips through list/get/search rows', () => {
    const stash = db.createStash({ name: 'A', files: [{ filename: 'a.txt', content: 'x' }] });
    expect(stash.backup_enabled).toBe(true);
    expect(db.getStash(stash.id)!.backup_enabled).toBe(true);
    expect(db.listStashes().stashes[0].backup_enabled).toBe(true);
  });

  it('setStashBackupEnabled flips the flag without a version snapshot', () => {
    const stash = db.createStash({ name: 'A', files: [{ filename: 'a.txt', content: 'x' }] });
    const updated = db.setStashBackupEnabled(stash.id, false)!;
    expect(updated.backup_enabled).toBe(false);
    expect(updated.version).toBe(1); // no version bump
    expect(db.setStashBackupEnabled('missing', true)).toBeNull();
  });

  it('updateStash can flip the flag inside a content update', () => {
    const stash = db.createStash({ name: 'A', files: [{ filename: 'a.txt', content: 'x' }] });
    const updated = db.updateStash(stash.id, { name: 'B', backup_enabled: false })!;
    expect(updated.name).toBe('B');
    expect(updated.backup_enabled).toBe(false);
  });

  describe('setStashFlags (BACKLOG #114)', () => {
    it('flips archived and backup_enabled together without a version bump', () => {
      const stash = db.createStash({ name: 'A', files: [{ filename: 'a.txt', content: 'x' }] });
      const updated = db.setStashFlags(stash.id, { archived: true, backup_enabled: false })!;
      expect(updated.archived).toBe(true);
      expect(updated.backup_enabled).toBe(false);
      expect(updated.version).toBe(1); // no version snapshot for flag-only flips
      const persisted = db.getStash(stash.id)!;
      expect(persisted.archived).toBe(true);
      expect(persisted.backup_enabled).toBe(false);
    });

    it('flips only the supplied flag, leaving the other untouched', () => {
      const stash = db.createStash({ name: 'A', files: [{ filename: 'a.txt', content: 'x' }] });
      const updated = db.setStashFlags(stash.id, { archived: true })!;
      expect(updated.archived).toBe(true);
      expect(updated.backup_enabled).toBe(true); // default, unchanged
    });

    it('returns null for a missing stash and when no flag is supplied', () => {
      const stash = db.createStash({ name: 'A', files: [{ filename: 'a.txt', content: 'x' }] });
      expect(db.setStashFlags('missing', { archived: true })).toBeNull();
      expect(db.setStashFlags(stash.id, {})).toBeNull();
    });

    it('fires exactly one update mutation event for a combined flag flip', () => {
      const events: StashMutationEvent[] = [];
      const stash = db.createStash({ name: 'Alpha', files: [{ filename: 'a.txt', content: 'x' }] });
      db.setMutationListener((event) => events.push(event));
      db.setStashFlags(stash.id, { archived: true, backup_enabled: false });
      expect(events).toEqual([{ action: 'update', stashId: stash.id, name: 'Alpha' }]);
    });
  });

  it('importAllData preserves an explicit opt-out and defaults the rest to enabled', () => {
    const row = {
      description: '',
      tags: '[]',
      metadata: '{}',
      version: 1,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    };
    db.importAllData({
      stashes: [
        { id: 's1', name: 'In', ...row },
        { id: 's2', name: 'Out', ...row, backup_enabled: false },
      ],
      stash_files: [],
    });
    expect(db.getStash('s1')!.backup_enabled).toBe(true);
    expect(db.getStash('s2')!.backup_enabled).toBe(false);
  });
});

describe('mutation listener', () => {
  function captureEvents(): StashMutationEvent[] {
    const events: StashMutationEvent[] = [];
    db.setMutationListener((event) => events.push(event));
    return events;
  }

  it('fires for create / update / archive / backup-toggle / delete with the stash name', () => {
    const events = captureEvents();
    const stash = db.createStash({ name: 'Alpha', files: [{ filename: 'a.txt', content: 'x' }] });
    db.updateStash(stash.id, { name: 'Beta' });
    db.archiveStash(stash.id, true);
    db.setStashBackupEnabled(stash.id, false);
    db.deleteStash(stash.id);

    expect(events).toEqual([
      { action: 'create', stashId: stash.id, name: 'Alpha' },
      { action: 'update', stashId: stash.id, name: 'Beta' },
      { action: 'update', stashId: stash.id, name: 'Beta' },
      { action: 'update', stashId: stash.id, name: 'Beta' },
      { action: 'delete', stashId: stash.id, name: 'Beta' },
    ]);
  });

  it('fires a whole-database event on import', () => {
    const events = captureEvents();
    db.importAllData({ stashes: [], stash_files: [] });
    expect(events).toEqual([{ action: 'import' }]);
  });

  it('does not fire for failed mutations', () => {
    const events = captureEvents();
    expect(db.updateStash('missing', { name: 'X' })).toBeNull();
    expect(db.deleteStash('missing')).toBe(false);
    expect(db.archiveStash('missing', true)).toBeNull();
    expect(events).toEqual([]);
  });

  it('a throwing listener never breaks the mutation', () => {
    db.setMutationListener(() => {
      throw new Error('listener exploded');
    });
    const stash = db.createStash({ name: 'A', files: [{ filename: 'a.txt', content: 'x' }] });
    expect(db.getStash(stash.id)).not.toBeNull();
    expect(db.deleteStash(stash.id)).toBe(true);
  });
});

describe('backup state store', () => {
  it('app settings round-trip and overwrite', () => {
    expect(db.getAppSetting('k')).toBeNull();
    db.setAppSetting('k', 'v1');
    db.setAppSetting('k', 'v2');
    expect(db.getAppSetting('k')).toBe('v2');
    db.deleteAppSetting('k');
    expect(db.getAppSetting('k')).toBeNull();
  });

  it('markBackupPending upserts but never downgrades a syncing row', () => {
    db.markBackupPending('s1', 'One');
    expect(db.getBackupState('s1')!.state).toBe('pending');

    db.setBackupStatesSyncing(['s1']);
    db.markBackupPending('s1', 'One renamed');
    const state = db.getBackupState('s1')!;
    expect(state.state).toBe('syncing');
    expect(state.stash_name).toBe('One renamed');
  });

  it('markBackupPendingDelete is a no-op without a prior state row', () => {
    db.markBackupPendingDelete('never-synced', 'Ghost');
    expect(db.getBackupState('never-synced')).toBeNull();

    db.markBackupPending('s1', 'One');
    db.markBackupPendingDelete('s1', 'One');
    expect(db.getBackupState('s1')!.pending_delete).toBe(true);
  });

  it('recordBackupSuccess clears error + pending flags; recordBackupErrors sets them', () => {
    db.markBackupPending('s1', 'One');
    db.recordBackupErrors(['s1'], 'broken');
    expect(db.getBackupState('s1')!.state).toBe('error');
    expect(db.getBackupState('s1')!.error).toBe('broken');

    db.recordBackupSuccess('s1', {
      stashName: 'One',
      contentHash: 'hash',
      commitSha: 'abc',
      syncedAt: '2026-06-12T00:00:00.000Z',
    });
    const state = db.getBackupState('s1')!;
    expect(state.state).toBe('idle');
    expect(state.error).toBeNull();
    expect(state.pending_delete).toBe(false);
    expect(state.last_commit_sha).toBe('abc');
  });

  it('listBackupCandidates reflects the backup_enabled flag', () => {
    const a = db.createStash({ name: 'A', files: [{ filename: 'a.txt', content: 'x' }] });
    db.setStashBackupEnabled(a.id, false);
    const candidates = db.listBackupCandidates();
    expect(candidates).toEqual([{ id: a.id, name: 'A', backup_enabled: false }]);
  });

  it('caps the backup log at 500 rows, dropping the oldest', () => {
    const base = {
      run_id: 'r',
      stash_id: null,
      stash_name: null,
      trigger: 'scheduled' as const,
      status: 'skipped' as const,
      action: null,
      message: '',
      commit_sha: null,
    };
    // Monotonic timestamps so "oldest" is well-defined: i → minute/second.
    for (let i = 0; i < 510; i++) {
      const mm = String(Math.floor(i / 60)).padStart(2, '0');
      const ss = String(i % 60).padStart(2, '0');
      db.insertBackupLogEntries([
        {
          ...base,
          started_at: `2026-01-01T00:${mm}:${ss}.000Z`,
          finished_at: `2026-01-01T00:${mm}:${ss}.500Z`,
          message: `entry-${i}`,
        },
      ]);
    }
    const count = rawDb().prepare('SELECT COUNT(*) AS c FROM backup_log').get() as { c: number };
    expect(count.c).toBe(500);
    // The newest row survives, the 10 oldest are pruned.
    const messages = db.getBackupLog({ limit: 500 }).map((e) => e.message);
    expect(messages[0]).toBe('entry-509');
    expect(messages).not.toContain('entry-0');
    expect(messages).not.toContain('entry-9');
    expect(messages).toContain('entry-10');
  });

  it('getBackupLog filters by stash and honours the limit', () => {
    const base = {
      run_id: 'r',
      trigger: 'manual' as const,
      status: 'success' as const,
      action: 'update',
      message: '',
      commit_sha: 'sha',
      started_at: '2026-01-01T00:00:00.000Z',
      finished_at: '2026-01-01T00:00:01.000Z',
    };
    db.insertBackupLogEntries([
      { ...base, stash_id: 's1', stash_name: 'One' },
      { ...base, stash_id: 's2', stash_name: 'Two' },
      { ...base, stash_id: null, stash_name: null, action: null },
    ]);
    expect(db.getBackupLog({ stashId: 's1' })).toHaveLength(1);
    expect(db.getBackupLog()).toHaveLength(3);
    expect(db.getBackupLog({ limit: 2 })).toHaveLength(2);
  });

  describe('a run with more stashes than rows are asked for or kept', () => {
    const run = (run_id: string, minute: number, stashes: number) => {
      const base = {
        run_id,
        trigger: 'manual' as const,
        status: 'success' as const,
        message: '',
        commit_sha: 'sha',
        started_at: `2026-01-01T00:0${minute}:00.000Z`,
        finished_at: `2026-01-01T00:0${minute}:01.000Z`,
      };
      const of = Array.from({ length: stashes }, (_, n) => `${run_id}-${n}`);
      db.insertBackupLogEntries([
        ...of.map((id) => ({ ...base, stash_id: id, stash_name: id, action: 'update' })),
        { ...base, stash_id: null, stash_name: null, action: null },
      ]);
    };
    const heads = (limit: number) =>
      db
        .getBackupLog({ limit })
        .flatMap((it, at) => (it.stash_id === null ? [[it.run_id, at]] : []));

    it('comes with its own entry first, in the same order each time', () => {
      run('a', 1, 40);
      run('b', 2, 40);
      // At the same moment: the rows of two runs are not mixed.
      run('c', 2, 40);
      expect(heads(200)).toEqual([
        ['c', 0],
        ['b', 41],
        ['a', 82],
      ]);
      expect(db.getBackupLog({ limit: 60 })).toEqual(db.getBackupLog({ limit: 200 }).slice(0, 60));
    });

    it('keeps its own entry when the log is pruned', () => {
      run('a', 1, 300);
      run('b', 2, 300);
      expect(heads(500)).toEqual([
        ['b', 0],
        ['a', 301],
      ]);
      run('c', 3, 600);
      expect(heads(500)).toEqual([['c', 0]]);
    });
  });
});
