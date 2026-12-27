import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as SESSION } from '@/app/api/admin/session/route';
import { GET as LEVELS } from '@/app/api/overview/levels/route';
import { GET as OVERVIEW } from '@/app/api/overview/route';
import { GET as SEEN, PUT as SET_SEEN } from '@/app/api/seen/route';
import { GET as RELATED } from '@/app/api/stashes/[id]/related/route';
import { GET as READ, PATCH } from '@/app/api/stashes/[id]/route';
import { GET as ACCESS_LOG } from '@/app/api/stashes/[id]/access-log/route';
import { GET as ACTIVITY } from '@/app/api/stashes/activity/route';
import { GET as STATS } from '@/app/api/stashes/stats/route';
import { POST as VALIDATE } from '@/app/api/tokens/validate/route';
import type { MapLevels } from '@/knowledge-types';
import { AUTO, daysOf, MAP_TIMES } from '@/map-days';
import { runBuilderToEnd } from '@/server/knowledge/builder';
import { getDb } from '@/server/singleton';

vi.mock('@/server/singleton', async () => {
  const { ClawStashDB } = await import('@/server/db');
  const db = new ClawStashDB(':memory:');
  return { getDb: () => db };
});

const LABEL = 'Night shift on lab-03';
let token = '';

const req = (path: string, method = 'GET', body?: unknown) =>
  new NextRequest(`http://localhost:3000/api${path}`, {
    method,
    ...(token && { headers: { authorization: `Bearer ${token}` } }),
    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const setSeen = (body: unknown) => SET_SEEN(req('/seen', 'PUT', body));

let id: string;

beforeEach(() => {
  vi.stubEnv('ADMIN_PASSWORD', '');
  token = '';
  getDb().knowledge.setSeen(null);
  for (const old of getDb().listStashes({ limit: 1000 }).stashes) getDb().deleteStash(old.id);
  id = getDb().createStash({ name: 'Proxy', files: [{ filename: 'a.md', content: 'x' }] }).id;
});
afterEach(() => vi.useRealTimers());

describe('/api/seen', () => {
  it('sets the date, answers with the one before and takes it back', async () => {
    const start = await (await SEEN(req('/seen'))).json();
    expect(start.until).toBeNull();
    // Nothing set yet: the last seven days.
    const days = (Date.now() - Date.parse(start.since)) / 86_400_000;
    expect(days).toBeCloseTo(7, 2);

    const until = '2026-03-01T10:00:00.000Z';
    expect(await (await setSeen({ until })).json()).toEqual({
      until,
      since: until,
      previous: null,
    });
    expect(await (await setSeen({ until: '2026-03-02' })).json()).toMatchObject({
      until: '2026-03-02T00:00:00.000Z',
      previous: until,
    });
    expect(await (await setSeen({ until: null })).json()).toMatchObject({ until: null });
    expect((await (await SEEN(req('/seen'))).json()).until).toBeNull();
  });

  it('takes the moment of an overview, not one after now', async () => {
    const { as_of } = await (await OVERVIEW(req('/overview'))).json();
    expect((await setSeen({ until: as_of })).status).toBe(200);
    for (const ahead of [1000, 86_400_000]) {
      const res = await setSeen({ until: new Date(Date.now() + ahead).toISOString() });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain('future');
    }
    expect(getDb().knowledge.seen()).toBe(as_of);
  });

  it('refuses anything that is no date', async () => {
    for (const body of [{}, { until: '' }, { until: 5 }, { until: 'today' }, [], 'nonsense']) {
      expect((await setSeen(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(getDb().knowledge.seen()).toBeNull();
  });
});

describe('GET /api/overview', () => {
  it('counts from the given date, else from "seen"', async () => {
    getDb().knowledge.setSeen('2026-03-01T10:00:00.000Z');
    const since = async (query: string) =>
      (await (await OVERVIEW(req(`/overview${query}`))).json()).since;
    expect(await since('')).toBe('2026-03-01T10:00:00.000Z');
    expect(await since('?since=seen')).toBe('2026-03-01T10:00:00.000Z');
    expect(await since('?since=2026-02-01')).toBe('2026-02-01T00:00:00.000Z');
    expect((await OVERVIEW(req('/overview?since=soon'))).status).toBe(400);
  });

  it('takes a number of days for the map, or `auto`, and nothing else', async () => {
    const overview = async (query: string) => (await OVERVIEW(req(`/overview${query}`))).json();
    expect((await overview('')).window).toBeNull();
    for (const days of [1, 90, 3650]) {
      const { as_of, window } = await overview(`?days=${days}&since=2026-02-01`);
      const from = new Date(Date.parse(as_of) - days * 86_400_000).toISOString();
      expect(window).toEqual({ days, from, inside: 1 });
    }
    const { as_of, window } = await overview('?days=auto');
    const from = new Date(Date.parse(as_of) - 365 * 86_400_000).toISOString();
    expect(window).toEqual({ days: 365, from, inside: 1, older: 0 });
    for (const bad of [
      '',
      '0',
      '-1',
      '+7',
      '1.5',
      '1e2',
      '3651',
      '99999999999',
      'week',
      'Auto',
      'auto ',
      '7d',
      ' 7',
    ]) {
      const res = await OVERVIEW(req(`/overview?days=${encodeURIComponent(bad)}`));
      expect(res.status, bad).toBe(400);
      expect((await res.json()).error).toMatch(/'days'.*'auto'/);
    }
  });
});

describe('GET /api/overview/levels', () => {
  it('has the map of every time the web GUI zooms through', async () => {
    const levels = async () => (await LEVELS(req('/overview/levels'))).json();
    expect(await levels()).toMatchObject({ ready: false, levels: [] });
    runBuilderToEnd(getDb());
    const { ready, levels: all, names } = await levels();
    expect(ready).toBe(true);
    type Level = { window: { days: number; older?: number } | null };
    expect(all.map((it: Level) => it.window?.days ?? 'all')).toEqual([
      'all',
      ...MAP_TIMES.map(daysOf),
    ]);
    expect(all.map((it: Level) => it.window?.older !== undefined).indexOf(true)).toBe(
      MAP_TIMES.indexOf(AUTO) + 1,
    );
    expect(names[id]).toMatchObject({ name: 'Proxy' });
  });

  it('has the map of the hits that the list has for the same words and tag', async () => {
    const add = (name: string, tags: string[]) =>
      getDb().createStash({ name, tags, files: [{ filename: 'a.md', content: 'proxy' }] }).id;
    const [tagged, other] = [add('Tagged', ['web']), add('Other', ['ops'])];
    add('Something else', []);
    getDb().updateStash(id, { tags: ['web'] });
    const levels = async (query: string) =>
      (await LEVELS(req(`/overview/levels${query}`))).json() as Promise<MapLevels>;
    const named = async (query: string) => Object.keys((await levels(query)).names).sort();

    expect(await levels('?search=tagged')).toMatchObject({ ready: false, total: 1, levels: [] });
    runBuilderToEnd(getDb());
    expect(await named('?search=tagged')).toEqual([tagged]);
    expect(await named('?search=proxy&tag=web')).toEqual([id, tagged].sort());
    expect(await levels('?search=proxy&tag=')).toMatchObject({ total: 4, match: 'all' });
    expect(await levels('?search=other%20tagged')).toMatchObject({ total: 2, match: 'any' });
    expect(await named('?search=other%20tagged')).toEqual([other, tagged].sort());
    const nothing = await levels('?search=%20');
    expect(nothing).toMatchObject({ total: 0, names: {} });
    expect((await levels(`?search=${'proxy'.repeat(401)}`)).total).toBe(0);
    for (const plain of ['', '?search=']) {
      const whole = await levels(plain);
      expect(whole).not.toHaveProperty('match');
      expect(whole.total).toBe(4);
    }
    expect(getDb().getAccessLog(tagged)).toEqual([]);
  });

  it('refuses a tag alone: the whole map would pass for an answer to it', async () => {
    for (const query of ['?tag=web', '?tag=web&search=']) {
      const res = await LEVELS(req(`/overview/levels${query}`));
      expect(res.status, query).toBe(400);
      expect((await res.json()).error).toContain('search');
    }
  });
});

describe('GET /api/stashes/:id/related', () => {
  it('answers from both ends of a link, without counting as a read', async () => {
    const part = getDb().createStash({
      files: [{ filename: 'b.md', content: 'y' }],
      links: [{ to: id, as: 'part_of' }],
    });
    const related = async (stash: string) =>
      (await (await RELATED(req(`/stashes/${stash}/related`), at(stash))).json()) as unknown;
    expect(await related(part.id)).toMatchObject({
      related: [{ id, why: 'part of' }],
      total: 1,
      belongs: { id, why: 'part of' },
      changed: { kind: 'new' },
    });
    expect(await related(id.slice(0, 8))).toMatchObject({
      related: [{ id: part.id, why: 'has as part' }],
      belongs: null,
    });
    getDb().knowledge.reset();
    expect(await related(id)).toMatchObject({ ready: false });
    runBuilderToEnd(getDb());
    expect(await related(id)).toMatchObject({ ready: true });
    expect(getDb().getAccessLog(id)).toEqual([]);
    expect((await RELATED(req('/stashes/ffffffff/related'), at('ffffffff'))).status).toBe(404);
  });
});

describe('GET /api/stashes/activity', () => {
  it('covers 30 days unless told otherwise, and 90 at most', async () => {
    const days = async (query: string) =>
      (await (await ACTIVITY(req(`/stashes/activity${query}`))).json()).days.length;
    expect(await days('')).toBe(30);
    expect(await days('?days=1')).toBe(1);
    expect(await days('?days=91')).toBe(90);
    expect(await days('?days=99999999999999999999')).toBe(30);
    for (const bad of ['0', '-5', 'x', '1.5', '']) expect(await days(`?days=${bad}`)).toBe(30);
  });
});

describe('GET /api/stashes/stats', () => {
  it('adds what could be tidied to the numbers of before', async () => {
    const before = getDb().getStats();
    const stats = await (await STATS(req('/stashes/stats'))).json();
    expect(stats).toMatchObject(before);
    expect(stats).toMatchObject({ with_state: 0, named_ended: [], similar_tags: [] });
  });
});

describe('scopes', () => {
  const READS: Record<string, () => Promise<Response>> = {
    overview: () => OVERVIEW(req('/overview')),
    levels: () => LEVELS(req('/overview/levels')),
    levelsOfSearch: () => LEVELS(req('/overview/levels?search=proxy')),
    seen: () => SEEN(req('/seen')),
    related: () => RELATED(req(`/stashes/${id}/related`), at(id)),
    activity: () => ACTIVITY(req('/stashes/activity')),
    accessLog: () => ACCESS_LOG(req(`/stashes/${id}/access-log`), at(id)),
    stats: () => STATS(req('/stashes/stats')),
  };
  const statuses = async () => [
    ...new Set(await Promise.all(Object.values(READS).map(async (call) => (await call()).status))),
  ];

  beforeEach(() => vi.stubEnv('ADMIN_PASSWORD', 'correct horse battery staple'));

  it('reading needs `read`, "seen" and a state need `write`', async () => {
    const until = '2026-03-01T10:00:00.000Z';
    const patch = () => PATCH(req(`/stashes/${id}`, 'PATCH', { state: 'Runs.' }), at(id));
    expect(await statuses()).toEqual([401]);
    expect((await setSeen({ until })).status).toBe(401);

    token = getDb().createApiToken('', ['mcp']).token;
    expect(await statuses()).toEqual([403]);

    token = getDb().createApiToken('', ['read']).token;
    expect(await statuses()).toEqual([200]);
    expect((await setSeen({ until })).status).toBe(403);
    expect((await patch()).status).toBe(403);
    expect(getDb().knowledge.seen()).toBeNull();
    expect(getDb().getStash(id)).not.toHaveProperty('state');

    token = getDb().createApiToken('', ['write']).token;
    expect((await setSeen({ until })).status).toBe(200);
    expect((await patch()).status).toBe(200);
  });

  it('names the token in the access log and nowhere below `read`', async () => {
    token = getDb().createApiToken(LABEL, ['write']).token;
    await READ(req(`/stashes/${id}`), at(id));
    await PATCH(req(`/stashes/${id}`, 'PATCH', { name: 'Other' }), at(id));
    const session = getDb().createAdminSession(1, 'correct horse battery staple').token;
    const own = token;
    token = session;
    await READ(req(`/stashes/${id}`), at(id));
    const log = await (await READS.accessLog()).json();
    expect(log.map((entry: { client: string | null }) => entry.client).sort()).toEqual([
      LABEL,
      LABEL,
      null,
    ]);
    token = own;
    expect(JSON.stringify(await (await READS.activity()).json())).toContain(LABEL);

    // Both answer to any token, whatever its scopes are.
    token = getDb().createApiToken(LABEL, ['mcp']).token;
    expect(await (await SESSION(req('/admin/session'))).text()).not.toContain(LABEL);
    expect(await (await VALIDATE(req('/tokens/validate', 'POST'))).text()).not.toContain(LABEL);
    expect((await READS.activity()).status).toBe(403);
  });
});
