import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { ClawStashDB } from '../db';
import { INITIAL_SCHEMA_SQL } from '../db-schema';
import { MIGRATIONS, applyPendingMigrations } from '../db-migrations';

/**
 * Per-file `attachment`, `encoding` and `updated_at` (#802): migration,
 * create / update round trips, base64 normalization, per-file timestamps,
 * search exclusion of base64 bytes, version snapshots and import / export.
 */

// "Hello, binary\0!" — includes a NUL byte so it is not valid text.
const BYTES = Buffer.from('Hello, binary\0!', 'latin1');
const B64 = BYTES.toString('base64');

function inner(db: ClawStashDB): Database.Database {
  return (db as unknown as { db: Database.Database }).db;
}

describe('migration 12 (stash file attachment / encoding / updated_at)', () => {
  it('adds the columns with defaults and backfills updated_at from the stash', () => {
    const raw = new Database(':memory:');
    raw.exec(INITIAL_SCHEMA_SQL);
    // Bring the schema to the state right before migration 12.
    raw.exec(
      `CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    );
    for (const m of MIGRATIONS.filter((x) => x.version < 12)) {
      m.up(raw);
      raw
        .prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
        .run(m.version, m.name);
    }
    raw
      .prepare(
        `INSERT INTO stashes (id, name, created_at, updated_at) VALUES ('s1', 'Old', '2025-01-01T00:00:00.000Z', '2025-02-03T04:05:06.000Z')`,
      )
      .run();
    raw
      .prepare(
        `INSERT INTO stash_files (id, stash_id, filename, content, language, sort_order) VALUES ('f1', 's1', 'a.md', '# hi', 'markdown', 0)`,
      )
      .run();
    raw
      .prepare(
        `INSERT INTO stash_versions (id, stash_id, version, created_at) VALUES ('v1', 's1', 1, '2025-01-01T00:00:00.000Z')`,
      )
      .run();
    raw
      .prepare(
        `INSERT INTO stash_version_files (id, version_id, filename, content) VALUES ('vf1', 'v1', 'a.md', '# hi')`,
      )
      .run();

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Migration 12 and every later one are still pending at this point.
    expect(applyPendingMigrations(raw)).toBe(MIGRATIONS.filter((x) => x.version >= 12).length);
    errSpy.mockRestore();

    expect(raw.prepare('SELECT attachment, encoding, updated_at FROM stash_files').get()).toEqual({
      attachment: 0,
      encoding: 'utf8',
      updated_at: '2025-02-03T04:05:06.000Z',
    });
    expect(raw.prepare('SELECT attachment, encoding FROM stash_version_files').get()).toEqual({
      attachment: 0,
      encoding: 'utf8',
    });
    // The CHECK constraint keeps the column to the two known encodings.
    expect(() => raw.prepare(`UPDATE stash_files SET encoding = 'latin1'`).run()).toThrow();
    raw.close();
  });

  it('runs on a fresh database (INITIAL_SCHEMA_SQL + every migration)', () => {
    const db = new ClawStashDB(':memory:');
    const cols = (inner(db).prepare('PRAGMA table_info(stash_files)').all() as { name: string }[])
      .map((c) => c.name)
      .sort();
    expect(cols).toEqual(
      expect.arrayContaining(['attachment', 'encoding', 'updated_at', 'content', 'filename']),
    );
    db.close();
  });
});

describe('ClawStashDB file attachment / encoding', () => {
  let db: ClawStashDB;

  beforeEach(() => {
    db = new ClawStashDB(':memory:');
  });

  afterEach(() => {
    db.close();
    vi.useRealTimers();
  });

  it('defaults to a rendered utf8 text file with updated_at = creation time', () => {
    const stash = db.createStash({ files: [{ filename: 'a.md', content: '# hi' }] });
    const [file] = db.getStash(stash.id)!.files;
    expect(file.attachment).toBe(false);
    expect(file.encoding).toBe('utf8');
    expect(file.updated_at).toBe(stash.created_at);
    expect(file.language).toBe('markdown');
    expect(stash.files[0]).toEqual(file);
  });

  it('round-trips a text attachment and a base64 file', () => {
    const stash = db.createStash({
      files: [
        { filename: 'notes.md', content: '# raw', attachment: true },
        { filename: 'blob.bin', content: B64, encoding: 'base64' },
      ],
    });
    const files = db.getStash(stash.id)!.files;
    expect(files.map((f) => [f.filename, f.attachment, f.encoding])).toEqual([
      ['notes.md', true, 'utf8'],
      ['blob.bin', true, 'base64'],
    ]);
    expect(Buffer.from(files[1].content, 'base64').equals(BYTES)).toBe(true);
    expect(db.getStashFile(stash.id, 'blob.bin')!.encoding).toBe('base64');
  });

  it('forces attachment for base64, canonicalizes it and skips language detection', () => {
    const wrapped = `${B64.slice(0, 8)}\n${B64.slice(8).replace(/=+$/, '')}\r\n`;
    const stash = db.createStash({
      files: [{ filename: 'data.json', content: wrapped, encoding: 'base64', attachment: false }],
    });
    const [file] = db.getStash(stash.id)!.files;
    expect(file.attachment).toBe(true);
    expect(file.content).toBe(B64);
    expect(file.language).toBe('');
  });

  it('rejects invalid base64 even when a caller bypasses validation', () => {
    expect(() =>
      db.createStash({ files: [{ filename: 'x.bin', content: 'not*base64', encoding: 'base64' }] }),
    ).toThrow(/not valid base64/);
  });

  it('reports decoded bytes as size for base64 files in every listing', () => {
    const stash = db.createStash({
      files: [
        { filename: 'a.txt', content: 'abcd' },
        { filename: 'b.bin', content: B64, encoding: 'base64' },
      ],
    });
    const meta = db.getStashMeta(stash.id)!;
    expect(meta.files.map((f) => f.size)).toEqual([4, BYTES.length]);
    expect(meta.total_size).toBe(4 + BYTES.length);
    expect(meta.files[1]).toMatchObject({ attachment: true, encoding: 'base64' });
    expect(meta.files[1].updated_at).toBe(stash.created_at);

    const listed = db.listStashes().stashes.find((s) => s.id === stash.id)!;
    expect(listed.total_size).toBe(4 + BYTES.length);
    expect(listed.files[1]).toEqual(meta.files[1]);

    expect(db.getStats().totalBytes).toBe(4 + BYTES.length);
    const node = db.getStashGraph().nodes.find((n) => n.id === stash.id)!;
    expect(node.total_size).toBe(4 + BYTES.length);
  });

  it('keeps updated_at for unchanged files and bumps changed and new ones', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const stash = db.createStash({
      files: [
        { filename: 'same.md', content: 'same' },
        { filename: 'edit.md', content: 'old' },
        { filename: 'flag.md', content: 'flag' },
        { filename: 'bin.bin', content: B64, encoding: 'base64' },
      ],
    });
    const created = '2026-01-01T00:00:00.000Z';

    vi.setSystemTime(new Date('2026-02-01T00:00:00.000Z'));
    const later = '2026-02-01T00:00:00.000Z';
    const updated = db.updateStash(stash.id, {
      files: [
        { filename: 'bin.bin', content: B64, encoding: 'base64' },
        { filename: 'same.md', content: 'same' },
        { filename: 'edit.md', content: 'new' },
        { filename: 'flag.md', content: 'flag', attachment: true },
        { filename: 'added.md', content: 'fresh' },
      ],
    })!;
    const at = Object.fromEntries(updated.files.map((f) => [f.filename, f.updated_at]));
    expect(at).toEqual({
      'bin.bin': created,
      'same.md': created,
      'edit.md': later,
      'flag.md': later,
      'added.md': later,
    });
    expect(updated.updated_at).toBe(later);

    // Switching the encoding of the same bytes is a change too.
    vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'));
    const again = db.updateStash(stash.id, {
      files: [{ filename: 'same.md', content: 'c2FtZQ==', encoding: 'base64' }],
    })!;
    expect(again.files[0].updated_at).toBe('2026-03-01T00:00:00.000Z');
  });

  it('a metadata-only update leaves every file timestamp alone', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const stash = db.createStash({ files: [{ filename: 'a.md', content: 'x' }] });
    vi.setSystemTime(new Date('2026-02-01T00:00:00.000Z'));
    const updated = db.updateStash(stash.id, { name: 'renamed' })!;
    expect(updated.files[0].updated_at).toBe('2026-01-01T00:00:00.000Z');
  });

  it('never matches base64 content in search, but still matches the filename', () => {
    // "needle" spelled out in base64 text must not be findable by its letters.
    const content = Buffer.from('zzz').toString('base64') + 'bmVlZGxl';
    const stash = db.createStash({
      name: 'Binary holder',
      files: [{ filename: 'photo-archive.bin', content: 'QUJD', encoding: 'base64' }],
    });
    db.createStash({
      name: 'Other',
      files: [{ filename: 'x.bin', content, encoding: 'base64' }],
    });
    const row = inner(db)
      .prepare('SELECT file_content FROM stashes_fts WHERE stash_id = ?')
      .get(stash.id) as { file_content: string };
    expect(row.file_content).toBe('');

    expect(db.searchStashes('QUJD').total).toBe(0);
    expect(db.searchStashes('bmVlZGxl').total).toBe(0);
    expect(db.searchStashes('photo').stashes.map((s) => s.id)).toEqual([stash.id]);
    // The LIKE path (search fallback / listStashes search) skips base64 too.
    expect(db.listStashes({ search: 'QUJD' }).total).toBe(0);
    expect(db.listStashes({ search: 'photo-archive' }).total).toBe(1);

    // A full rebuild (import path) applies the same rule.
    db.rebuildFtsIndex();
    expect(db.searchStashes('QUJD').total).toBe(0);
  });

  it('snapshots and restores attachment / encoding with version history', () => {
    const stash = db.createStash({
      files: [
        { filename: 'img.png', content: B64, encoding: 'base64' },
        { filename: 'plain.md', content: 'p', attachment: true },
      ],
    });
    db.updateStash(stash.id, { files: [{ filename: 'plain.md', content: 'rendered' }] });

    const v1 = db.getStashVersion(stash.id, 1)!;
    expect(v1.files.map((f) => [f.filename, f.attachment, f.encoding])).toEqual([
      ['img.png', true, 'base64'],
      ['plain.md', true, 'utf8'],
    ]);
    const current = db.getStashVersion(stash.id, 2)!;
    expect(current.files).toEqual([
      {
        filename: 'plain.md',
        content: 'rendered',
        language: 'markdown',
        sort_order: 0,
        attachment: false,
        encoding: 'utf8',
      },
    ]);
    const list = db.getStashVersions(stash.id);
    expect(list.find((v) => v.version === 1)!.total_size).toBe(BYTES.length + 1);

    const restored = db.restoreStashVersion(stash.id, 1)!;
    expect(restored.files.map((f) => [f.filename, f.attachment, f.encoding])).toEqual([
      ['img.png', true, 'base64'],
      ['plain.md', true, 'utf8'],
    ]);
    expect(restored.files[0].content).toBe(B64);
  });

  it('exports and re-imports the new columns', () => {
    const stash = db.createStash({
      files: [
        { filename: 'img.png', content: B64, encoding: 'base64' },
        { filename: 'a.md', content: 'a', attachment: true },
      ],
    });
    db.updateStash(stash.id, { name: 'v2' });
    const before = db.getStash(stash.id)!;
    const data = db.exportAllData();

    const target = new ClawStashDB(':memory:');
    target.importAllData(data);
    const after = target.getStash(stash.id)!;
    expect(after.files).toEqual(before.files);
    expect(target.getStashVersion(stash.id, 1)!.files.map((f) => f.encoding)).toEqual([
      'base64',
      'utf8',
    ]);
    target.close();
  });

  it('imports pre-#802 export rows as text files stamped with the stash time', () => {
    db.importAllData({
      stashes: [
        {
          id: 's1',
          name: 'Old',
          description: '',
          tags: '[]',
          metadata: '{}',
          version: 1,
          created_at: '2025-01-01T00:00:00.000Z',
          updated_at: '2025-02-02T00:00:00.000Z',
        },
      ],
      stash_files: [
        { id: 'f1', stash_id: 's1', filename: 'a.md', content: 'x', language: '', sort_order: 0 },
        {
          id: 'f2',
          stash_id: 's1',
          filename: 'b.bin',
          content: 'QUJD\n',
          language: '',
          sort_order: 1,
          attachment: 0,
          encoding: 'base64',
          updated_at: '2025-03-03T00:00:00.000Z',
        },
      ],
    });
    const files = db.getStash('s1')!.files;
    expect(files[0]).toMatchObject({
      attachment: false,
      encoding: 'utf8',
      updated_at: '2025-02-02T00:00:00.000Z',
    });
    // base64 forces attachment and is stored canonical.
    expect(files[1]).toMatchObject({
      attachment: true,
      encoding: 'base64',
      content: 'QUJD',
      updated_at: '2025-03-03T00:00:00.000Z',
    });
  });
});
