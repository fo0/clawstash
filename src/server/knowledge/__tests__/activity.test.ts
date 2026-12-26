import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClawStashDB } from '../../db';

let db: ClawStashDB;
let id: string;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-05-10T08:00:00.000Z'), toFake: ['Date'] });
  db = new ClawStashDB(':memory:');
  id = db.createStash({ name: 'Caddy — host', files: [] }).id;
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});

const activity = (days = 3) => db.knowledge.activity(days);
const log = (
  ...args: Parameters<ClawStashDB['logAccess']> extends [string, ...infer R] ? R : never
) => db.logAccess(id, ...args);

describe('activity', () => {
  it('has every day, also those without any', () => {
    expect(activity()).toEqual({
      since: '2026-05-08T00:00:00.000Z',
      days: [
        { day: '2026-05-08', reads: 0, writes: 0 },
        { day: '2026-05-09', reads: 0, writes: 0 },
        { day: '2026-05-10', reads: 0, writes: 0 },
      ],
      clients: [],
      top: [],
    });
  });

  it('covers 1 to 90 days', () => {
    for (const [days, count] of [
      [0, 1],
      [-5, 1],
      [NaN, 1],
      [1, 1],
      [30.7, 30],
      [90, 90],
      [1000, 90],
    ]) {
      expect(activity(days).days).toHaveLength(count);
    }
    expect(activity(90).days[0].day).toBe('2026-02-10');
  });

  it('counts reads and writes by day, from the first moment of the first one', () => {
    for (const time of ['07T23:59:59.999', '08T00:00:00.000', '10T07:00:00.000']) {
      vi.setSystemTime(new Date(`2026-05-${time}Z`));
      for (const action of [
        ...['read', 'read_file:a.md', 'read_versions', 'read_version:2', 'read_version_diff:1..2'],
        ...['create', 'update', 'archive', 'restore_version:1', 'state'],
      ]) {
        log('mcp', action);
      }
    }
    // Rows of old installs without a "T".
    db.knowledge.db.exec(
      `INSERT INTO access_log (id, stash_id, source, timestamp) VALUES ('x', '${id}', 'api', '2026-05-08 09:00:00')`,
    );
    vi.setSystemTime(new Date('2026-05-10T08:00:00.000Z'));
    const { days, top } = activity();
    expect(days).toEqual([
      { day: '2026-05-08', reads: 3, writes: 5 },
      { day: '2026-05-09', reads: 0, writes: 0 },
      { day: '2026-05-10', reads: 2, writes: 5 },
    ]);
    expect(top).toEqual([{ id, sign: 'Caddy', reads: 5 }]);
  });

  it('names callers by token, else by user agent without version, else by the way in', () => {
    log('mcp', 'read', undefined, 'node', 'atlas on nas');
    log('mcp', 'update', undefined, undefined, 'atlas on nas');
    log('mcp', 'read');
    log('api', 'read', undefined, 'curl/8.5.0');
    log('api', 'read', undefined, 'curl/8.6.0');
    log('api', 'read', undefined, 'curl/8.6.0');
    log('api', 'update', undefined, 'nightly (python-httpx/0.28)');
    log('api', 'read', undefined, '/');
    log('ui', 'read', undefined, 'Mozilla/5.0 (X11; Linux x86_64)');
    log('ui', 'read', undefined, 'Mozilla/5.0 (Windows NT 10.0)');
    log('ui', 'read_versions', undefined, 'only looked');
    expect(activity().clients).toEqual([
      { name: 'curl', via: 'api', reads: 3, writes: 0 },
      { name: 'Web', via: 'ui', reads: 2, writes: 0 },
      { name: 'atlas on nas', via: 'mcp', reads: 1, writes: 1 },
      { name: 'MCP', via: 'mcp', reads: 1, writes: 0 },
      { name: 'REST', via: 'api', reads: 1, writes: 0 },
      { name: 'nightly', via: 'api', reads: 0, writes: 1 },
    ]);
  });

  it('lists the 20 busiest callers and the 10 most read stashes', () => {
    for (let i = 0; i < 30; i++) log('api', 'read', undefined, `${'x'.repeat(80)}${i}`, `c${i}`);
    log('api', 'read', undefined, `agent-${'x'.repeat(200)}`);
    log('api', 'read', undefined, `agent-${'x'.repeat(200)}`);
    for (let i = 0; i < 12; i++) {
      const other = db.createStash({ name: `Stash ${i}`, files: [] }).id;
      for (let k = 0; k <= i; k++) db.logAccess(other, 'mcp', 'read');
    }
    const { clients, top } = activity();
    expect(clients).toHaveLength(20);
    expect(clients[1].name).toHaveLength(60);
    expect(top.map(({ sign, reads }) => [sign, reads]).slice(0, 2)).toEqual([
      ['Caddy', 32],
      ['Stash 11', 12],
    ]);
    expect(top).toHaveLength(10);
  });

  it('counts the web GUI by day and as a caller, but not for the most read stashes', () => {
    const other = db.createStash({ name: 'Keycloak', files: [] }).id;
    for (let i = 0; i < 3; i++) log('ui', 'read');
    log('mcp', 'read');
    for (let i = 0; i < 2; i++) db.logAccess(other, 'api', 'read_file:a.md');
    const { days, clients, top } = activity(1);
    expect(days).toMatchObject([{ reads: 6 }]);
    expect(clients).toContainEqual({ name: 'Web', via: 'ui', reads: 3, writes: 0 });
    expect(top).toEqual([
      { id: other, sign: 'Keycloak', reads: 2 },
      { id, sign: 'Caddy', reads: 1 },
    ]);
  });
});
