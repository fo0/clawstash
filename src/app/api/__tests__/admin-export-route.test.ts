import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import AdmZip from 'adm-zip';
import { getDb } from '@/server/singleton';
import { GET } from '@/app/api/admin/export/route';

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});

// Open mode, whatever the shell exports: the handler is under test, not auth.
vi.stubEnv('ADMIN_PASSWORD', '');

/**
 * The export route streams a ZIP built by `archiver`. This pins the archive
 * path end to end (entry names, valid ZIP, JSON payloads) so an archiver
 * major bump that changes the API or the output cannot pass unnoticed (#808).
 */
describe('GET /api/admin/export', () => {
  it('streams a valid ZIP with every table and a manifest', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const stash = getDb().createStash({
      name: 'Export me',
      files: [{ filename: 'note.md', content: '# hello' }],
    });

    const res = await GET(new NextRequest('http://localhost:3000/api/admin/export'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    expect(res.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="clawstash-export-.+\.zip"$/,
    );

    const zip = new AdmZip(Buffer.from(await res.arrayBuffer()));
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names.sort()).toEqual([
      'manifest.json',
      'map_places.json',
      'stash_files.json',
      'stash_links.json',
      'stash_version_files.json',
      'stash_versions.json',
      'stashes.json',
    ]);

    const read = (name: string) => JSON.parse(zip.readAsText(name));
    const stashes = read('stashes.json') as Array<{ id: string; name: string }>;
    expect(stashes.map((s) => s.id)).toContain(stash.id);
    expect(stashes.find((s) => s.id === stash.id)?.name).toBe('Export me');
    const files = read('stash_files.json') as Array<{ stash_id: string; filename: string }>;
    expect(files).toContainEqual(
      expect.objectContaining({ stash_id: stash.id, filename: 'note.md' }),
    );
    const manifest = read('manifest.json') as { exportedAt: string; version: string };
    expect(manifest.version).toBe('1.0');
    expect(Number.isNaN(Date.parse(manifest.exportedAt))).toBe(false);
  });
});
