import { describe, expect, it } from 'vitest';
import type { BackupLogEntry, BackupSettings, BackupStatusResponse } from '../../../types';
import { busyDays, dayBars, ranksOf } from '../activity';
import {
  draftOf,
  faultOf,
  pairOf,
  rhythm,
  runBars,
  runsOf,
  settingsOf,
  standing,
  whatOf,
  whyOf,
  wordOf,
} from '../backupWords';
import { statePrompt, tagsPrompt } from '../prompts';
import { bareName, importedLines, languages } from '../storageWords';

const settings: BackupSettings = {
  enabled: true,
  repoOwner: 'example',
  repoName: 'backup',
  branch: 'main',
  pathPrefix: 'stashes',
  intervalMinutes: 1440,
  deleteMode: 'remove',
  commitAuthorName: 'Backup',
  commitAuthorEmail: 'backup@example.com',
  oauthClientId: 'client-of-the-server',
};
const entry = (run: string, day: number, more: Partial<BackupLogEntry>): BackupLogEntry => ({
  id: `${run} ${more.stash_id}`,
  run_id: run,
  stash_id: null,
  stash_name: null,
  trigger: 'scheduled',
  status: 'success',
  action: null,
  message: '',
  commit_sha: null,
  started_at: `2027-01-0${day}T12:00:00Z`,
  finished_at: `2027-01-0${day}T12:00:01Z`,
  ...more,
});

describe('backup runs', () => {
  const runs = runsOf([
    entry('c', 3, { status: 'error', message: 'no access', trigger: 'manual' }),
    entry('b', 2, { status: 'skipped', message: 'No changes' }),
    entry('a', 1, { stash_id: 's1', stash_name: 'caddy', action: 'update' }),
    entry('a', 1, { stash_id: 's2', stash_name: 'keycloak', action: 'delete' }),
    entry('a', 1, { commit_sha: 'abc', message: 'Synced 1 stash(es), removed 1' }),
  ]);
  it('are read from the log, the newest first', () => {
    expect(runs.map(({ id }) => id)).toEqual(['c', 'b', 'a']);
    expect(runs.map(whatOf)).toEqual(['Failed', 'No changes', '2 stashes']);
    expect(runs[0]).toMatchObject({ by: 'by hand', error: 'no access' });
    expect(runs[2]?.stashes.map(({ removed }) => removed)).toEqual([false, true]);
  });
  it('are known by their stashes when the entry of their own is lost', () => {
    const [run] = runsOf([
      entry('z', 1, { stash_id: 's3', stash_name: 'wiki', commit_sha: 'def', trigger: 'manual' }),
      entry('z', 1, { stash_id: 's4', stash_name: 'router', trigger: 'manual' }),
    ]);
    expect(run).toMatchObject({ id: 'z', by: 'by hand', status: 'success', commit: 'def' });
    expect(whatOf(run!)).toBe('2 stashes');
  });
  it('count all stashes, also those that are not in the log', () => {
    const [run] = runsOf([
      entry('y', 1, { message: 'Synced 298 stash(es), removed 2' }),
      entry('y', 1, { stash_id: 's3', stash_name: 'wiki' }),
    ]);
    expect(whatOf(run!)).toBe('300 stashes');
    expect(run!.stashes).toHaveLength(1);
    expect(runBars([run!])[0]).toMatchObject({ value: 300 });
  });
  it('say how many failed when the others were written, and why for each', () => {
    const says = 'GitHub API POST /repos/a/b/git/trees failed (422): Not valid';
    const [run] = runsOf([
      entry('x', 1, { status: 'error', message: `1 of 300 stashes failed. wiki: ${says}` }),
      entry('x', 1, { stash_id: 's3', stash_name: 'wiki', status: 'error', message: says }),
      entry('x', 1, { stash_id: 's4', stash_name: 'router', commit_sha: 'def' }),
    ]);
    expect(whatOf(run!)).toBe('1 of 300 failed');
    expect(run!.stashes.map(({ error }) => error)).toEqual([says, '']);
    expect(whyOf(run!.error)).toBe('1 of 300 stashes failed. wiki: Not valid (422)');
    const [alone] = runsOf([
      entry('w', 1, { status: 'error', message: `wiki: ${says}` }),
      entry('w', 1, { stash_id: 's3', stash_name: 'wiki', status: 'error', message: says }),
    ]);
    expect(whatOf(alone!)).toBe('Failed');
    expect(whyOf(alone!.error)).toBe('wiki: Not valid (422)');
  });
  it('become bars with the newest on the right', () => {
    const bars = runBars(runs, 2);
    expect(bars.map(({ key, bad }) => [key, bad])).toEqual([
      ['b', false],
      ['c', true],
    ]);
    expect(bars[1]?.says).toContain('failed');
  });
  it('say why without the address', () => {
    expect(whyOf('GitHub API GET /repos/a/b failed (403): No access')).toBe('No access (403)');
    expect(whyOf('GitHub API GET /user failed (500)')).toBe('GitHub refused (500)');
    expect(whyOf('fetch failed')).toBe('fetch failed');
  });
});

describe('how the backup stands', () => {
  const state = { state: 'idle', last_synced_at: '2027-01-01', pending_delete: false } as never;
  const waits = { state: 'pending', last_synced_at: '2027-01-01', pending_delete: false } as never;
  const status = (more: object) =>
    ({
      configured: true,
      repoFullName: 'example/backup',
      health: { consecutiveFailures: 0 },
      states: [state, waits],
      ...more,
    }) as unknown as BackupStatusResponse;
  it('says it in a few words', () => {
    expect(standing(status({}), 2).text).toBe('1 of 2 backed up');
    expect(standing(status({}), 1).text).toBe('All 1 backed up');
    expect(standing(status({ configured: false }), 2).text).toBe('Not connected');
    expect(standing(status({ configured: false, repoFullName: null }), 2).text).toBe('Not set up');
    const failing = standing(status({ health: { consecutiveFailures: 1 } }), 2);
    expect(failing).toMatchObject({ failed: 1, text: '1 run failed' });
    expect([wordOf(state), wordOf(waits)]).toEqual(['', 'waits']);
  });
  it('names the rhythm', () => {
    expect(rhythm({ enabled: true, intervalMinutes: 360 })).toBe('every 6 h');
    expect(rhythm({ enabled: true, intervalMinutes: 0 })).toBe('after each change');
    expect(rhythm({ enabled: false, intervalMinutes: 360 })).toBe('only by hand');
  });
});

describe('the backup form', () => {
  it('goes to the server as it came, but trimmed', () => {
    const draft = draftOf(settings);
    expect(draft.repo).toBe('example/backup');
    expect(settingsOf(draft, settings)).toEqual(settings);
    const changed = settingsOf({ ...draft, repo: ' a/b ', branch: ' ' }, settings);
    expect(changed).toMatchObject({ repoOwner: 'a', repoName: 'b', branch: 'main' });
    expect(changed.oauthClientId).toBe('client-of-the-server');
  });
  it('knows what is not a repository', () => {
    expect(['a', 'a/', '/b', 'a/b/c', ''].map(pairOf)).toEqual(Array(5).fill(null));
    const draft = draftOf(settings);
    expect(faultOf({ ...draft, repo: 'a/b/c' })).toContain('owner/name');
    expect(faultOf({ ...draft, repo: '' })).toBe('');
    expect(faultOf({ ...draft, commitAuthorEmail: ' ' })).toContain('author');
  });
});

describe('activity', () => {
  const days = Array.from({ length: 30 }, (_, n) => ({
    day: `2027-01-${String(n + 1).padStart(2, '0')}`,
    reads: n >= 20 ? n : 0,
    writes: 0,
  }));
  it('starts with the first call, a week at least', () => {
    expect(busyDays(days)[0]?.day).toBe('2027-01-21');
    const quiet = days.map((day) => ({ ...day, reads: 0 }));
    expect(busyDays(quiet)).toHaveLength(7);
    expect(busyDays(days.slice(0, 3))).toHaveLength(3);
    expect(dayBars(days, 'reads')[20]?.says).toMatch(/21 Jan.*: 20 reads, 0 writes/);
  });
  it('names the way in once', () => {
    const ranks = ranksOf([
      { name: 'REST', via: 'api', reads: 1, writes: 1 },
      { name: 'atlas', via: 'mcp', reads: 5, writes: 2 },
    ]);
    expect(ranks.map(({ name, more }) => [name, more])).toEqual([
      ['atlas', 'MCP, 2 writes'],
      ['REST', '1 write'],
    ]);
  });
});

describe('storage', () => {
  it('counts what the server does not name as others', () => {
    const topLanguages = [
      { language: 'markdown', count: 5 },
      { language: 'yaml', count: 2 },
      { language: 'go', count: 1 },
    ];
    const names = languages({ topLanguages, totalFiles: 10 }, 2).map((it) => [it.name, it.value]);
    expect(names).toEqual([
      ['Markdown', 5],
      ['YAML', 2],
      ['Others', 3],
    ]);
  });
  it('leaves the ended word out of a name', () => {
    expect(['caddy [archived]', 'caddy', '[old]'].map(bareName)).toEqual([
      'caddy',
      'caddy',
      '[old]',
    ]);
  });
  it('says what an import brought, also one of an older server', () => {
    const imported = { stashes: 1, files: 2, versions: 3, versionFiles: 3 };
    expect(importedLines({ message: '', imported })).toEqual({
      done: '1 stash, 2 files, 3 versions',
      left: '',
    });
    const more = { ...imported, links: 1, places: 0, skipped: { links: 2, places: 0 } };
    const lines = importedLines({ message: '', imported: more });
    expect(lines.done).toContain('1 link, 0 places');
    expect(lines.left).toMatch(/2 links$/);
  });
});

describe('the prompts', () => {
  const origin = 'https://stash.example.com';
  const groups = [
    [
      { tag: 'tool', count: 7 },
      { tag: 'say "hi"', count: 1 },
    ],
  ];
  const prompts = [statePrompt(origin), tagsPrompt(origin, groups)];
  it('name the server and never a token', () => {
    for (const text of prompts) {
      expect(text).toContain(`${origin}/mcp`);
      expect(text).toContain('Bearer $CLAWSTASH_TOKEN');
      expect(text).not.toMatch(/cs_\w/);
    }
    expect(prompts[1]).toContain('"tool" (7), "say \\"hi\\"" (1)');
  });
  it('name tools and calls that exist', async () => {
    const { TOOL_DEFS } = await import('../../../server/tool-defs');
    const { getOpenApiSpec } = await import('../../../server/openapi');
    const tools = TOOL_DEFS.map(({ name }) => name as string);
    const paths = Object.keys(getOpenApiSpec(origin).paths);
    for (const text of prompts) {
      const named = text.match(/\b(?:get|list|read|update)_\w+/g) ?? [];
      expect(named.length).toBeGreaterThan(2);
      expect(named.filter((name) => !tools.includes(name))).toEqual([]);
      const calls = text.match(/(?<=(?:GET|PATCH) )\/api\/[\w/{}]+/g) ?? [];
      expect(calls.filter((path) => !paths.includes(path))).toEqual([]);
    }
  });
});
