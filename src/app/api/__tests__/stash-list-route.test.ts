import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '@/app/api/stashes/route';
import { getDb } from '@/server/singleton';
import answersBefore from './fixtures/list-answers.json';
import { fillListStore } from './fixtures/list-store';

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});

// Open mode, whatever the shell exports: the handler is under test, not auth.
vi.stubEnv('ADMIN_PASSWORD', '');

const get = (query: string) => GET(new NextRequest(`http://localhost:3000/api/stashes?${query}`));

interface Row {
  id: string;
  name: string;
  state?: string;
  change?: { kind: string };
}

async function list(query: string) {
  const res = await get(query);
  expect(res.status, query).toBe(200);
  return (await res.json()) as {
    stashes: Row[];
    total: number;
    next?: string | null;
    since?: string;
    rows?: { id: string; cells: string[] }[];
  };
}
const names = async (query: string) => (await list(query)).stashes.map(({ name }) => name);

/** One small file each; all at the same moment unless a test moves the clock. */
const create = (name: string, content = 'x', tags: string[] = []) =>
  getDb().createStash({ name, tags, files: [{ filename: 'a.md', content }] });

function clear() {
  for (const { id } of getDb().listStashes({ limit: 1000 }).stashes) getDb().deleteStash(id);
}

describe('GET /api/stashes without the new parameters', () => {
  it('answers byte for byte as before them', async () => {
    fillListStore(getDb());
    for (const [query, before] of Object.entries(answersBefore)) {
      expect(await (await get(query)).text(), query).toBe(before);
    }
    clear();
  });
});

describe('GET /api/stashes with the new parameters', () => {
  beforeEach(() => {
    clear();
    getDb().knowledge.setSeen(null);
  });

  it('adds what is known about each stash', async () => {
    create('Reverse Proxy', '# Proxy\n\nCaddy answers for every host here.\n');
    const { stashes, total, next } = await list('sort=updated');
    expect({ total, next }).toEqual({ total: 1, next: null });
    expect(stashes[0]).toMatchObject({
      name: 'Reverse Proxy',
      sign: 'Reverse Proxy',
      state: 'Caddy answers for every host here.',
      state_by: 'page',
      reads: 0,
      ended: false,
      belongs: null,
      total_size: 44,
    });
    expect(stashes[0]).not.toHaveProperty('change');
  });

  it('sorts names as people do, both ways, with a fixed order for equal ones', async () => {
    const sorted = ['äpfel', 'Birnen', 'birnen', 'Note 2', 'note 10', 'Ofen', 'Öl', 'Übersicht'];
    for (const name of [...sorted, 'Zebra', 'Zebra'].reverse()) create(name);
    // Case decides only between names that are equal otherwise, lower case first.
    const up = ['äpfel', 'birnen', 'Birnen', 'Note 2', 'note 10', 'Ofen', 'Öl', 'Übersicht'];
    expect(await names('sort=name')).toEqual([...up, 'Zebra', 'Zebra']);
    expect(await names('sort=name&dir=desc')).toEqual([...up, 'Zebra', 'Zebra'].reverse());

    const ids = async () => (await list('sort=name')).stashes.map(({ id }) => id);
    expect(await ids()).toEqual(await ids());
  });

  it('sorts by the date it shows, which a new name or tag does not move', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const made = ['a', 'b', 'c'].map((name, i) => {
        vi.setSystemTime(`2026-03-0${i + 1}T10:00:00Z`);
        return create(name);
      });
      vi.setSystemTime('2026-03-04T10:00:00Z');
      getDb().updateStash(made[1].id, { files: [{ filename: 'a.md', content: 'y' }] });
      vi.setSystemTime('2026-03-05T10:00:00Z');
      getDb().updateStash(made[0].id, { tags: ['later'] });

      const { stashes } = await list('sort=changed');
      expect(stashes).toMatchObject([
        { name: 'b', changed_at: '2026-03-04T10:00:00.000Z' },
        { name: 'c', changed_at: '2026-03-03T10:00:00.000Z' },
        { name: 'a', changed_at: '2026-03-01T10:00:00.000Z' },
      ]);
      expect(await names('sort=changed&dir=asc')).toEqual(['a', 'c', 'b']);
      expect(await names('sort=updated')).toEqual(['a', 'b', 'c']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sorts by the short name that the table shows', async () => {
    for (const name of ['Lab — Zigbee', 'Lab — Backup', 'Media']) create(name);
    expect(await names('sort=sign')).toEqual(['Lab — Backup', 'Media', 'Lab — Zigbee']);
  });

  it('sorts by size in shown units and by reads', async () => {
    // 5 characters in 10 bytes against 6 in 6: `size` counts characters.
    create('five', 'äöüßä');
    const six = create('six', 'abcdef');
    const seven = create('seven', 'abcdefg');
    expect(await names('sort=size')).toEqual(['seven', 'six', 'five']);
    for (const id of [six.id, six.id, seven.id]) getDb().logAccess(id, 'api', 'read');
    getDb().logAccess(seven.id, 'api', 'read_versions');
    getDb().logAccess(seven.id, 'api', 'update');
    // `reads` of a row does not count the web GUI, so the order must not either.
    for (let i = 0; i < 3; i++) getDb().logAccess(seven.id, 'ui', 'read');
    expect(await names('sort=reads')).toEqual(['six', 'seven', 'five']);
    expect(await names('sort=reads&dir=asc')).toEqual(['five', 'seven', 'six']);
  });

  it.each(['updated', 'changed', 'created', 'name', 'sign', 'size', 'reads'])(
    'pages by %s lose nothing and repeat nothing while others write',
    async (sort) => {
      const all = Array.from({ length: 9 }, (_, i) => create(`Note ${i}`, 'x'.repeat(i + 1)));
      all.forEach(({ id }, i) => {
        for (let n = 0; n < i; n++) getDb().logAccess(id, 'api', 'read');
      });
      const seen: string[] = [];
      let query: string | null = `sort=${sort}&limit=3`;
      let page = 0;
      while (query) {
        const { stashes, next }: Awaited<ReturnType<typeof list>> = await list(query);
        seen.push(...stashes.map(({ id }) => id));
        query = next ? `limit=3&after=${next}` : null;
        if (++page > 3) continue;
        // Someone changes a stash that was shown and adds one, first in most orders.
        getDb().updateStash(stashes[0].id, { name: `A ${page}` });
        create(`0 ${page}`, 'x'.repeat(100));
      }
      expect(page).toBeGreaterThanOrEqual(3);
      expect(new Set(seen).size).toBe(seen.length);
      const untouched = all.filter(({ id }) => getDb().getStash(id)!.version === 1);
      for (const { id } of untouched) expect(seen).toContain(id);
    },
  );

  it('has no next page after a last one that is full', async () => {
    for (const name of ['a', 'b', 'c', 'd']) create(name);
    const { next } = await list('sort=name&limit=2');
    const last = await list(`limit=2&after=${next}`);
    expect(last).toMatchObject({ stashes: [{ name: 'c' }, { name: 'd' }], next: null });
    expect(await list('sort=name&limit=4')).toMatchObject({ total: 4, next: null });
  });

  it('survives the deletion of the stash a page ended with', async () => {
    for (const name of ['a', 'b', 'c', 'd']) create(name);
    const { stashes, next } = await list('sort=name&limit=2');
    getDb().deleteStash(stashes[1].id);
    const rest = await list(`after=${next}`);
    expect(rest.stashes.map(({ name }) => name)).toEqual(['c', 'd']);
    expect(rest).toMatchObject({ total: 3, next: null });
  });

  it('takes pages by number as well, at most 200 rows each', async () => {
    for (let i = 0; i < 205; i++) create(`Note ${i}`);
    expect((await list('sort=name&limit=5000')).stashes).toHaveLength(200);
    expect((await list('sort=name&limit=0')).stashes).toHaveLength(50);
    expect((await list('sort=name&limit=-1')).stashes).toHaveLength(50);
    expect(await names('sort=name&limit=2&page=3')).toEqual(['Note 4', 'Note 5']);
    expect((await list('sort=name&page=99')).stashes).toEqual([]);
    expect((await list('sort=name&page=99999999999999999999')).stashes).toHaveLength(50);
  });

  it('finds full and short IDs, each once, and leaves out unknown ones', async () => {
    const [a, b] = [create('a'), create('b')];
    create('c');
    expect(
      await names(`sort=name&ids=${b.id},${a.id.slice(0, 8)},,${a.id},ffffffff,%20nobody`),
    ).toEqual(['a', 'b']);
    // An empty list of favorites is no list of everything.
    expect(await list('ids=')).toMatchObject({ stashes: [], total: 0, next: null });
  });

  it('refuses ambiguous IDs and too many', async () => {
    const at = '2026-01-02T00:00:00.000Z';
    getDb().importAllData({
      stashes: ['1111', '2222'].map((part) => ({
        ...{ id: `aaaaaaaa-${part}-4111-8111-111111111111`, name: part, description: '' },
        ...{ tags: '[]', metadata: '{}', created_at: at, updated_at: at },
      })),
      stash_files: [],
      stash_versions: [],
      stash_version_files: [],
    });
    const ambiguous = await get('ids=aaaaaaaa');
    expect(ambiguous.status).toBe(400);
    expect((await ambiguous.json()).error).toContain('ambiguous');
    expect((await get(`ids=${Array(101).fill('x').join()}`)).status).toBe(400);
    expect((await get(`ids=${Array(100).fill('x').join()}`)).status).toBe(200);
  });

  it('filters ended stashes', async () => {
    const [current, old] = [create('Current'), create('Old')];
    create('Notes [archived]');
    getDb().archiveStash(create('Shelved').id, true);
    getDb().setStashNotes(current.id, { links: [{ to: old.id, as: 'replaces' }] });
    expect(await names('sort=name&ended=false')).toEqual(['Current']);
    expect(await names('sort=name&ended=true')).toEqual(['Notes [archived]', 'Old', 'Shelved']);
    expect(await names('sort=name&ended=true&archived=false')).toEqual(['Notes [archived]', 'Old']);
  });

  it('marks and filters what changed, by date and since "seen"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime('2026-03-01T10:00:00Z');
      const old = create('Old', '| Thing | Version |\n|---|---|\n| Caddy | 2.1.0 |\n');
      const tagged = create('Tagged');
      vi.setSystemTime('2026-03-03T10:00:00Z');
      create('New');
      getDb().updateStash(old.id, {
        files: [
          { filename: 'a.md', content: '| Thing | Version |\n|---|---|\n| Caddy | 2.2.0 |\n' },
        ],
      });
      getDb().updateStash(tagged.id, { tags: ['later'] });

      const all = await list('since=2026-03-02&sort=name');
      expect(all.since).toBe('2026-03-02T00:00:00.000Z');
      expect(all.stashes.map(({ name, change }) => [name, change?.kind])).toEqual([
        ['New', 'new'],
        ['Old', 'changed'],
        ['Tagged', undefined],
      ]);
      expect(all.stashes[1].change).toMatchObject({
        values: [{ label: 'Caddy', old: '2.1.0', now: '2.2.0' }],
      });
      expect(await names('since=2026-03-02&changed=true&sort=name')).toEqual(['New', 'Old']);
      expect(await names('since=2026-03-02&changed=false')).toEqual(['Tagged']);
      expect(await names('since=2026-03-02T12:00:00%2B02:00&changed=true&sort=name')).toEqual([
        'New',
        'Old',
      ]);

      // Nothing marked as seen: the last seven days. Then only what came later.
      expect((await list('changed=true')).total).toBe(3);
      getDb().knowledge.setSeen('2026-03-03T10:00:00.000Z');
      expect(await list('changed=true')).toMatchObject({
        total: 0,
        since: '2026-03-03T10:00:00.000Z',
      });
      expect((await list('since=seen')).stashes.every(({ change }) => !change)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the parameter it cannot use', async () => {
    const cases: Record<string, string> = {
      'sort=rank': "'sort'",
      'sort=': "'sort'",
      'dir=up': "'dir'",
      'ended=1': "'ended'",
      'changed=yes': "'changed'",
      'since=yesterday': "'since'",
      'since=': "'since'",
      'since=2026-02-30': "'since'",
      'since=2026-03-01T10:00:00': "'since'",
      'after=x': "'after'",
      [`after=${Buffer.from('["name","asc",5,"x"]').toString('base64url')}`]: "'after'",
      'search=x&ended=true': "'ended'",
      'search=x&sort=name': "'sort'",
      'archived=1&sort=name': "'archived'",
    };
    for (const [query, name] of Object.entries(cases)) {
      const res = await get(query);
      expect(res.status, query).toBe(400);
      expect((await res.json()).error, query).toContain(name);
    }
    create('a');
    create('b');
    const { next } = await list('sort=name&limit=1');
    expect((await get(`after=${next}&page=2`)).status).toBe(400);
  });
});

describe('GET /api/stashes?search=', () => {
  const TABLE = '| Service | Version |\n|---|---|\n| Keycloak | 26.8.4 |\n';

  beforeEach(clear);

  it('answers with the table row on the first page, within the filters', async () => {
    const { id } = create('Login', TABLE, ['auth']);
    for (let i = 0; i < 3; i++) create(`Other ${i}`, 'keycloak');
    const { rows, stashes } = await list('search=keycloak&limit=2');
    expect(rows).toMatchObject([{ id, cells: ['Keycloak', '26.8.4'] }]);
    expect(stashes[0]).not.toHaveProperty('sign');
    expect((await list('search=keycloak&limit=2&page=1')).rows).toHaveLength(1);
    expect((await list('search=keycloak&tag=auth&archived=false')).rows).toHaveLength(1);
    for (const query of ['limit=2&page=2', 'tag=other', 'archived=true']) {
      expect(await list(`search=keycloak&${query}`), query).not.toHaveProperty('rows');
    }
    expect(await list('search=nothing')).not.toHaveProperty('rows');
  });

  it('describes the hits when asked with a date, in the order of the search', async () => {
    create('Keycloak', TABLE);
    create('Login', 'keycloak');
    const plain = await list('search=keycloak');
    const { stashes, since } = await list('search=keycloak&since=2026-01-01');
    expect(since).toBe('2026-01-01T00:00:00.000Z');
    expect(stashes.map(({ id }) => id)).toEqual(plain.stashes.map(({ id }) => id));
    expect(stashes[0]).toMatchObject({ sign: 'Keycloak', change: { kind: 'new' } });
  });
});
