import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import AdmZip from 'adm-zip';
import { getDb } from '@/server/singleton';
import { GET as EXPORT } from '@/app/api/admin/export/route';
import { POST } from '@/app/api/admin/import/route';

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});

// Open mode, whatever the shell exports: the handlers are under test, not auth.
vi.stubEnv('ADMIN_PASSWORD', '');

const AT = '2026-01-02T00:00:00.000Z';
const PROXY = 'aaaaaaaa-1111-4111-8111-111111111111';
const LOGIN = 'bbbbbbbb-2222-4222-8222-222222222222';

const stashRow = (id: string, name: string) => ({
  id,
  name,
  description: '',
  tags: '[]',
  metadata: '{}',
  version: 2,
  archived: 0,
  backup_enabled: 1,
  created_at: AT,
  updated_at: AT,
});
const versionRow = {
  id: 'v1',
  stash_id: PROXY,
  name: 'Proxy',
  description: '',
  tags: '[]',
  metadata: '{}',
  version: 1,
  created_by: 'api',
  created_at: AT,
  change_summary: '{}',
};
const link = (over: Record<string, unknown> = {}) => ({
  stash_id: PROXY,
  target_id: LOGIN,
  kind: 'see',
  created_by: 'agent',
  created_at: AT,
  ...over,
});
const place = (over: Record<string, unknown> = {}) => ({
  stash_id: PROXY,
  cell: 3,
  placed_at: AT,
  ...over,
});

/** What every export has held since the beginning, i.e. an old ZIP. */
const OLD_FILES = {
  'stashes.json': [stashRow(PROXY, 'Proxy'), stashRow(LOGIN, 'Login')],
  'stash_files.json': [
    { id: 'f1', stash_id: PROXY, filename: 'a.md', content: 'x', language: '', sort_order: 0 },
  ],
  'stash_versions.json': [versionRow],
  'stash_version_files.json': [],
};

/** A ZIP of `files`; a string or buffer is stored as it is, anything else as JSON. */
function zipOf(files: Record<string, unknown>): Buffer {
  const zip = new AdmZip();
  for (const [name, value] of Object.entries(files)) {
    const raw = typeof value === 'string' || Buffer.isBuffer(value);
    zip.addFile(name, Buffer.from(raw ? (value as string) : JSON.stringify(value)));
  }
  return zip.toBuffer();
}

async function upload(zip: Buffer): Promise<{ status: number; body: Record<string, unknown> }> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(zip)]), 'export.zip');
  const encoded = new Response(form);
  const body = Buffer.from(await encoded.arrayBuffer());
  const res = await POST(
    new NextRequest('http://localhost:3000/api/admin/import', {
      method: 'POST',
      body,
      headers: {
        'content-type': encoded.headers.get('content-type')!,
        'content-length': String(body.length),
      },
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getDb().importAllData({ stashes: [], stash_files: [] });
});
afterEach(() => vi.restoreAllMocks());

describe('POST /api/admin/import', () => {
  it('a round trip keeps links, places and version starts', async () => {
    const started = '2026-01-01T08:00:00.000Z';
    getDb().importAllData({
      stashes: OLD_FILES['stashes.json'],
      stash_files: OLD_FILES['stash_files.json'],
      stash_versions: [{ ...versionRow, started_at: started }],
      stash_links: [link(), link({ stash_id: LOGIN, target_id: PROXY, kind: 'part_of' })],
      map_places: [place(), place({ stash_id: LOGIN, cell: 19 })],
    });
    const before = getDb().exportAllData();
    expect(before.stash_links).toHaveLength(2);
    expect(before.map_places).toHaveLength(2);
    expect(before.stash_versions[0].started_at).toBe(started);

    const res = await EXPORT(new NextRequest('http://localhost:3000/api/admin/export'));
    const zip = Buffer.from(await res.arrayBuffer());
    getDb().importAllData({ stashes: [], stash_files: [] });
    expect(getDb().exportAllData().stash_links).toEqual([]);

    const { status, body } = await upload(zip);
    expect(status).toBe(200);
    expect(body.imported).toMatchObject({
      stashes: 2,
      links: 2,
      places: 2,
      skipped: { links: 0, places: 0 },
    });
    expect(getDb().exportAllData()).toEqual(before);
  });

  it('imports an old ZIP without the new files', async () => {
    const { status, body } = await upload(zipOf(OLD_FILES));
    expect(status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      imported: { stashes: 2, files: 1, versions: 1, versionFiles: 0 },
    });
    const after = getDb().exportAllData();
    expect(after.stash_links).toEqual([]);
    expect(after.map_places).toEqual([]);
    expect(after.stash_versions).toMatchObject([{ id: 'v1', created_at: AT }]);
  });

  it('skips and counts the rows it cannot keep', async () => {
    const { status, body } = await upload(
      zipOf({
        ...OLD_FILES,
        'stash_links.json': [link(), link({ target_id: PROXY }), link({ stash_id: 'gone' }), 7],
        'map_places.json': [place(), place({ stash_id: LOGIN }), place({ stash_id: 'gone' })],
      }),
    );
    expect(status).toBe(200);
    expect(body.imported).toMatchObject({
      links: 1,
      places: 1,
      skipped: { links: 3, places: 2 },
    });
    const after = getDb().exportAllData();
    expect(after.stash_links).toEqual([link()]);
    expect(after.map_places).toEqual([place()]);
  });

  describe('refuses the whole ZIP and keeps the store', () => {
    // An empty list with a lot of space in it: fine but for its size.
    const huge = Buffer.alloc(64 * 1024 * 1024 + 1, ' ');
    huge.write('[');
    huge.write(']', huge.length - 1);
    it.each<[string, Record<string, unknown>]>([
      ['links that are not JSON', { 'stash_links.json': '[{"stash_id":' }],
      ['links that are not a list', { 'stash_links.json': { a: 1 } }],
      ['places that are not a list', { 'map_places.json': 'null' }],
      ['a file of links that is too large', { 'stash_links.json': huge }],
      ['a file of places that is too large', { 'map_places.json': huge }],
      [
        'a version start of the wrong type',
        { 'stash_versions.json': [{ ...versionRow, started_at: { at: AT } }] },
      ],
    ])('%s', async (_name, broken) => {
      const kept = getDb().createStash({
        name: 'Kept',
        files: [{ filename: 'a.md', content: 'here' }],
      });
      const { status } = await upload(zipOf({ ...OLD_FILES, ...broken }));
      expect(status).toBe(400);
      expect(getDb().getStash(kept.id)?.files[0].content).toBe('here');
      expect(getDb().exportAllData().stashes).toHaveLength(1);
    });
  });
});
