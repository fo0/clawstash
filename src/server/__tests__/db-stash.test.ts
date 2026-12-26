import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { ClawStashDB } from '../db';

/**
 * Characterization tests for stash CRUD + FTS sync (refs #144).
 *
 * Written as a safety net BEFORE the VersionStore / SearchStore split so
 * any regression in:
 *
 * - row insertion / deletion
 * - file storage (multi-file, sort_order)
 * - FTS index synchronization
 * - cascade behaviour
 *
 * shows up immediately after the refactor. The tests use an in-memory
 * SQLite path so they are deterministic and zero-cost (no fs writes).
 */
function makeDb(): ClawStashDB {
  // ClawStashDB resolves dbPath via better-sqlite3 directly when given
  // ':memory:'. `path.dirname(':memory:')` is '.', so the mkdir guard
  // is a no-op for the cwd.
  return new ClawStashDB(':memory:');
}

function ftsCount(db: ClawStashDB, stashId: string): number {
  const inner = (db as unknown as { db: Database.Database }).db;
  return (
    inner.prepare('SELECT COUNT(*) AS c FROM stashes_fts WHERE stash_id = ?').get(stashId) as {
      c: number;
    }
  ).c;
}

function ftsRow(
  db: ClawStashDB,
  stashId: string,
): { name: string; description: string; tags: string; filenames: string; file_content: string } {
  const inner = (db as unknown as { db: Database.Database }).db;
  return inner
    .prepare(
      'SELECT name, description, tags, filenames, file_content FROM stashes_fts WHERE stash_id = ?',
    )
    .get(stashId) as {
    name: string;
    description: string;
    tags: string;
    filenames: string;
    file_content: string;
  };
}

describe('ClawStashDB stash CRUD + FTS sync', () => {
  let db: ClawStashDB;

  beforeEach(() => {
    db = makeDb();
  });

  afterEach(() => {
    db.close();
  });

  describe('createStash', () => {
    it('persists row with provided metadata', () => {
      const s = db.createStash({
        name: 'Hello',
        description: 'desc',
        tags: ['t1', 't2'],
        metadata: { foo: 'bar' },
        files: [{ filename: 'a.md', content: 'aaa' }],
      });
      const fetched = db.getStash(s.id);
      expect(fetched).not.toBeNull();
      expect(fetched!.name).toBe('Hello');
      expect(fetched!.description).toBe('desc');
      expect(fetched!.tags).toEqual(['t1', 't2']);
      expect(fetched!.metadata).toEqual({ foo: 'bar' });
      expect(fetched!.version).toBe(1);
      expect(fetched!.files).toHaveLength(1);
      expect(fetched!.files[0].filename).toBe('a.md');
      expect(fetched!.files[0].content).toBe('aaa');
    });

    it('inserts one FTS row per stash containing name/description/tags/files', () => {
      const s = db.createStash({
        name: 'Searchable Title',
        description: 'rocket-science notes',
        tags: ['python', 'ml'],
        files: [
          { filename: 'main.py', content: 'def neural(): pass' },
          { filename: 'README.md', content: 'docs' },
        ],
      });
      expect(ftsCount(db, s.id)).toBe(1);
      const fts = ftsRow(db, s.id);
      expect(fts.name).toBe('Searchable Title');
      expect(fts.description).toBe('rocket-science notes');
      expect(fts.tags).toBe('python ml');
      expect(fts.filenames).toContain('main.py');
      expect(fts.filenames).toContain('README.md');
      expect(fts.file_content).toContain('def neural()');
      expect(fts.file_content).toContain('docs');
    });

    it('preserves file sort_order based on input array index', () => {
      const s = db.createStash({
        name: 'order-test',
        files: [
          { filename: 'b.txt', content: '2' },
          { filename: 'a.txt', content: '1' },
          { filename: 'c.txt', content: '3' },
        ],
      });
      const fetched = db.getStash(s.id)!;
      expect(fetched.files.map((f) => f.filename)).toEqual(['b.txt', 'a.txt', 'c.txt']);
      expect(fetched.files.map((f) => f.sort_order)).toEqual([0, 1, 2]);
    });

    it('records the initial version (v1) automatically', () => {
      const s = db.createStash({ name: 'v1', files: [{ filename: 'x.txt', content: 'x' }] });
      const versions = db.getStashVersions(s.id);
      // Either one stored v1 OR a "current-" pseudo-entry plus stored v1;
      // we require that at least one v1 record exists.
      const v1 = versions.find((v) => v.version === 1);
      expect(v1).toBeTruthy();
      expect(v1!.name).toBe('v1');
    });
  });

  describe('updateStash', () => {
    it('updates name + content and syncs FTS', () => {
      const s = db.createStash({
        name: 'old',
        files: [{ filename: 'f.txt', content: 'old-content' }],
      });
      const updated = db.updateStash(s.id, {
        name: 'new',
        files: [{ filename: 'f.txt', content: 'new-content' }],
      });
      expect(updated!.name).toBe('new');
      expect(updated!.version).toBe(2);
      expect(updated!.files[0].content).toBe('new-content');

      const fts = ftsRow(db, s.id);
      expect(fts.name).toBe('new');
      expect(fts.file_content).toContain('new-content');
      expect(fts.file_content).not.toContain('old-content');
    });

    it('returns null when stash does not exist', () => {
      expect(db.updateStash('does-not-exist', { name: 'x' })).toBeNull();
    });

    it('preserves unrelated fields on partial update', () => {
      const s = db.createStash({
        name: 'n',
        description: 'd',
        tags: ['k'],
        files: [{ filename: 'x.md', content: 'hi' }],
      });
      const updated = db.updateStash(s.id, { name: 'n2' });
      expect(updated!.name).toBe('n2');
      expect(updated!.description).toBe('d');
      expect(updated!.tags).toEqual(['k']);
      expect(updated!.files[0].content).toBe('hi');
    });

    it('snapshots previous state into stash_versions before applying', () => {
      const s = db.createStash({
        name: 'pre',
        files: [{ filename: 'f.txt', content: 'one' }],
      });
      db.updateStash(s.id, { name: 'post', files: [{ filename: 'f.txt', content: 'two' }] });
      const v1 = db.getStashVersion(s.id, 1);
      expect(v1).not.toBeNull();
      expect(v1!.name).toBe('pre');
      expect(v1!.files[0].content).toBe('one');
    });
  });

  describe('deleteStash', () => {
    it('removes the row and the FTS entry', () => {
      const s = db.createStash({
        name: 'doomed',
        files: [{ filename: 'x.txt', content: 'bye' }],
      });
      const other = db.createStash({
        name: `After ${s.id}`,
        files: [{ filename: 'x.txt', content: s.id }],
      });
      expect(ftsCount(db, s.id)).toBe(1);
      expect(db.deleteStash(s.id)).toBe(true);
      expect(db.getStash(s.id)).toBeNull();
      expect(ftsCount(db, s.id)).toBe(0);
      expect(ftsCount(db, other.id)).toBe(1);
    });

    it('returns false for unknown stash id', () => {
      expect(db.deleteStash('nope')).toBe(false);
    });

    it('cascades to stash_files (FK ON DELETE CASCADE)', () => {
      const s = db.createStash({
        name: 'parent',
        files: [
          { filename: 'a.txt', content: 'a' },
          { filename: 'b.txt', content: 'b' },
        ],
      });
      const inner = (db as unknown as { db: Database.Database }).db;
      const beforeFiles = (
        inner.prepare('SELECT COUNT(*) AS c FROM stash_files WHERE stash_id = ?').get(s.id) as {
          c: number;
        }
      ).c;
      expect(beforeFiles).toBe(2);
      db.deleteStash(s.id);
      const afterFiles = (
        inner.prepare('SELECT COUNT(*) AS c FROM stash_files WHERE stash_id = ?').get(s.id) as {
          c: number;
        }
      ).c;
      expect(afterFiles).toBe(0);
    });

    it('cascades to stash_versions and stash_version_files', () => {
      const s = db.createStash({
        name: 'parent',
        files: [{ filename: 'a.txt', content: 'a' }],
      });
      // Force an extra version
      db.updateStash(s.id, { name: 'parent2' });

      const inner = (db as unknown as { db: Database.Database }).db;
      const versionsBefore = (
        inner.prepare('SELECT COUNT(*) AS c FROM stash_versions WHERE stash_id = ?').get(s.id) as {
          c: number;
        }
      ).c;
      expect(versionsBefore).toBeGreaterThanOrEqual(1);

      db.deleteStash(s.id);
      const versionsAfter = (
        inner.prepare('SELECT COUNT(*) AS c FROM stash_versions WHERE stash_id = ?').get(s.id) as {
          c: number;
        }
      ).c;
      expect(versionsAfter).toBe(0);

      const versionFilesAfter = (
        inner
          .prepare(
            'SELECT COUNT(*) AS c FROM stash_version_files WHERE version_id IN (SELECT id FROM stash_versions WHERE stash_id = ?)',
          )
          .get(s.id) as { c: number }
      ).c;
      expect(versionFilesAfter).toBe(0);
    });
  });

  // access_log CASCADEs with the stash, so it cannot preserve a deletion
  // record; deletion_audit has no FK and must survive the deleted row. #42.
  describe('deletion audit trail (#42)', () => {
    it('records a surviving deletion_audit row with name + source', () => {
      const s = db.createStash({ name: 'to-delete', files: [{ filename: 'x.txt', content: 'x' }] });
      db.deleteStash(s.id, { source: 'mcp', ip: '1.2.3.4', userAgent: 'agent/1' });

      const audit = db.getDeletionAudit();
      const entry = audit.find((a) => a.stash_id === s.id);
      expect(entry).toBeTruthy();
      expect(entry!.stash_name).toBe('to-delete');
      expect(entry!.source).toBe('mcp');
      expect(entry!.ip).toBe('1.2.3.4');
      expect(entry!.user_agent).toBe('agent/1');
      // The stash itself is gone but the audit row remains (no cascade).
      expect(db.getStash(s.id)).toBeNull();
    });

    it('defaults source to api and leaves ip/user_agent null without context', () => {
      const s = db.createStash({ name: 'ctxless', files: [{ filename: 'y.txt', content: 'y' }] });
      db.deleteStash(s.id);

      const entry = db.getDeletionAudit().find((a) => a.stash_id === s.id);
      expect(entry).toBeTruthy();
      expect(entry!.source).toBe('api');
      expect(entry!.ip ?? null).toBeNull();
      expect(entry!.user_agent ?? null).toBeNull();
    });

    it('writes no audit row when the stash does not exist', () => {
      const before = db.getDeletionAudit().length;
      expect(db.deleteStash('missing-id')).toBe(false);
      expect(db.getDeletionAudit().length).toBe(before);
    });
  });

  describe('getStashGraph archived handling (#140)', () => {
    function seedActiveAndArchived(): { active: string; archived: string } {
      const active = db.createStash({
        name: 'active-graph',
        tags: ['shared'],
        files: [{ filename: 'a.txt', content: 'a' }],
      });
      const archived = db.createStash({
        name: 'archived-graph',
        tags: ['shared'],
        files: [{ filename: 'b.txt', content: 'b' }],
      });
      db.archiveStash(archived.id, true);
      return { active: active.id, archived: archived.id };
    }

    it('excludes archived stashes by default', () => {
      const { active, archived } = seedActiveAndArchived();
      const graph = db.getStashGraph();
      const ids = graph.nodes.filter((n) => n.type === 'stash').map((n) => n.id);
      expect(ids).toContain(active);
      expect(ids).not.toContain(archived);
    });

    it('includes archived stashes with include_archived', () => {
      const { active, archived } = seedActiveAndArchived();
      const graph = db.getStashGraph({ include_archived: true });
      const ids = graph.nodes.filter((n) => n.type === 'stash').map((n) => n.id);
      expect(ids).toContain(active);
      expect(ids).toContain(archived);
    });

    it('counts total_stashes over the same population as the nodes', () => {
      seedActiveAndArchived();
      expect(db.getStashGraph().total_stashes).toBe(1);
      expect(db.getStashGraph({ include_archived: true }).total_stashes).toBe(2);
    });
  });

  describe('getStats totalBytes (#129)', () => {
    it('sums content length across all files and is 0 on an empty database', () => {
      expect(db.getStats().totalBytes).toBe(0);

      db.createStash({
        name: 'sized',
        files: [
          { filename: 'a.txt', content: 'abcde' },
          { filename: 'b.txt', content: 'xyz' },
        ],
      });
      db.createStash({ name: 'second', files: [{ filename: 'c.txt', content: '12' }] });

      const stats = db.getStats();
      expect(stats.totalBytes).toBe(10);
      // Same measure the list view reports as `total_size`.
      expect(stats.totalFiles).toBe(3);
    });
  });

  describe('stash files multi-file behaviour', () => {
    it('replaces full file list on update when files key is provided', () => {
      const s = db.createStash({
        name: 'multi',
        files: [
          { filename: 'a.txt', content: 'a' },
          { filename: 'b.txt', content: 'b' },
        ],
      });
      const updated = db.updateStash(s.id, {
        files: [{ filename: 'only.txt', content: 'only' }],
      });
      expect(updated!.files).toHaveLength(1);
      expect(updated!.files[0].filename).toBe('only.txt');
    });

    it('keeps file list when files key is absent on update', () => {
      const s = db.createStash({
        name: 'keep-files',
        files: [{ filename: 'a.txt', content: 'a' }],
      });
      const updated = db.updateStash(s.id, { name: 'still-here' });
      expect(updated!.files).toHaveLength(1);
      expect(updated!.files[0].content).toBe('a');
    });
  });
});
