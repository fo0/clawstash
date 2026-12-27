// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiHttpError } from '../../../api';
import type { StashContext } from '../../../knowledge-types';
import type { Stash, StashVersion, StashVersionListItem } from '../../../types';
import App from '../../app/App';
import { dismiss, getNotices } from '../../app/toast';
import { forgetAll } from '../../app/useLoad';
import { day } from '../../shared/when';
import { showAs } from '../useChangePages';
import { changeWords, pickOf } from '../useVersions';

vi.mock('../../../api', async (original) => {
  const real = await original<typeof import('../../../api')>();
  return {
    ...real,
    api: Object.fromEntries(Object.keys(real.api).map((name) => [name, vi.fn()])),
  };
});
vi.mock('../../map/MapScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { MapScreen: () => <Screen title="Map">{null}</Screen> };
});

const ID = '11111111-1111-4111-8111-111111111111';
const mocked = vi.mocked(api);

/** By the clock of the reader: the same day and hour in every time zone. */
const local = (month: number, day: number, hour: number, minute = 0) =>
  new Date(2026, month - 1, day, hour, minute).toISOString();

/** What the store holds: a stash whose only file says its version. */
let count: number;
let kept: number;
let texts: Map<number, string>;
let changed: StashContext['changed'];
const textOf = (n: number) => texts.get(n) ?? `# Caddy\n\nRuns 2.${n}\n`;
const versionOf = (n: number): StashVersion => ({
  id: `v${n}`,
  stash_id: ID,
  name: 'caddy',
  description: '',
  tags: [],
  metadata: {},
  version: n,
  created_by: 'mcp',
  created_at: '',
  files: [{ filename: 'caddy.md', content: textOf(n), language: '', sort_order: 0 }],
});
const stashOf = (): Stash =>
  ({
    ...versionOf(count),
    id: ID,
    archived: false,
    backup_enabled: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: local(12, 2, 12),
  }) as unknown as Stash;
const itemOf = (n: number): StashVersionListItem => ({
  id: `v${n}`,
  stash_id: ID,
  name: 'caddy',
  description: '',
  version: n,
  created_by: 'mcp',
  created_at: '',
  started_at: local(11, 1, 10, n % 60),
  written_by: 'mcp',
  file_count: 1,
  total_size: 100 + n,
});

const url = () => location.pathname + location.search;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const rows = () => [...document.querySelectorAll<HTMLElement>('.sv-row')];
const row = (n: number) => document.querySelector<HTMLElement>(`[data-version="${n}"]`)!;
const heading = () => document.querySelector('.sv-head h2')?.textContent;
const lines = (tone: 'add' | 'del') =>
  [...document.querySelectorAll(`.t-${tone} .t-tx`)].map((it) => it.textContent);
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
const copied = () => vi.mocked(navigator.clipboard.writeText).mock.lastCall?.[0];

async function open(query: string, sign = '.sv') {
  history.replaceState(null, '', `/stash/${ID}?${query}`);
  render(<App />);
  await waitFor(() => expect(document.querySelector(sign)).toBeTruthy());
}
const openVersions = async (query = '') => {
  await open(`tab=versions${query}`, '.sv-row');
};
const shows = (n: number) => waitFor(() => expect(lines('add')).toEqual([`Runs 2.${n}`]));

function phone() {
  window.innerWidth = 375;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(375);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  showAs.set('lines');
  forgetAll();
  count = 7;
  kept = 200;
  texts = new Map();
  changed = null;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1384);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(476);
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  window.innerWidth = 1440;
  mocked.adminCheckSession.mockResolvedValue({ authenticated: true, authRequired: false } as never);
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 48 } as never);
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.getBackupSettings.mockResolvedValue({ unhealthy: false } as never);
  mocked.getBuildVersion.mockResolvedValue({ update_available: false, latest: null } as never);
  mocked.getStash.mockImplementation(async () => stashOf());
  mocked.getRelated.mockImplementation(
    async () => ({ ready: true, related: [], total: 0, belongs: null, changed }) as StashContext,
  );
  mocked.getSeen.mockResolvedValue({ until: null, since: local(12, 3, 12) });
  mocked.getVersions.mockImplementation(async (_, limit = 1e9) =>
    Array.from({ length: Math.min(limit, kept, count) }, (_, i) => itemOf(count - i)),
  );
  mocked.getVersion.mockImplementation(async (_, n) => {
    if (n <= count - kept) throw new ApiHttpError('Version not found', 404);
    return versionOf(n);
  });
  mocked.restoreVersion.mockImplementation(async (_, n) => {
    texts.set(count + 1, textOf(n));
    count++;
    return stashOf();
  });
});
afterEach(() => {
  cleanup();
  Object.values(getNotices()).forEach((it) => it && dismiss(it.id));
  window.innerWidth = 1024;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('changes', () => {
  it('starts at the version the reader saw last', async () => {
    changed = {
      id: ID,
      name: 'caddy',
      sign: 'caddy',
      kind: 'changed',
      at: '',
      from: 5,
      to: 7,
      values: [{ label: 'Runs', old: '2.5', now: '2.7' }],
      more: 2,
      state: '',
      main: null,
    };
    await open('tab=changes', '.t-add');
    expect(screen.getByText(`since ${day(local(12, 3, 12))}, v5 → v7`)).toBeTruthy();
    expect(document.querySelector('.sv-values')?.textContent).toBe('Runswas 2.5now 2.7+2');
    expect([lines('del'), lines('add')]).toEqual([['Runs 2.5'], ['Runs 2.7']]);
    expect(mocked.getVersion.mock.calls.map(([, n]) => n)).toEqual([5]);
  });

  it('else shows the last two versions', async () => {
    await open('tab=changes', '.t-add');
    expect(screen.getByText(`${day(local(12, 2, 12))}, v6 → v7`)).toBeTruthy();
    expect(lines('del')).toEqual(['Runs 2.6']);
  });

  it('is one line while there is one version, and when the one before is gone', async () => {
    count = 1;
    await open('tab=changes', '.sv .t-none');
    expect(screen.getByText('Only one version so far')).toBeTruthy();
    expect(mocked.getVersion).not.toHaveBeenCalled();
    cleanup();
    forgetAll();
    [count, kept] = [7, 1];
    await open('tab=changes', '.sv [role=alert]');
    expect(screen.getByText('The version before this one is no longer kept')).toBeTruthy();
  });

  it('steps from change to change and copies the diff', async () => {
    texts.set(6, 'a\nb\nc\nd\n');
    texts.set(7, 'A\nb\nc\nD\n');
    await open('tab=changes', '.t-add');
    const status = () => document.querySelector('.sv-steps b')?.textContent;
    expect(status()).toBe('2 changes');
    fireEvent.click(button('Next change'));
    fireEvent.click(button('Next change'));
    expect(status()).toBe('2 / 2');
    expect(document.querySelector('[data-at] .t-tx')?.textContent).toBe('d');
    fireEvent.click(button('Next change'));
    expect(status()).toBe('2 / 2');
    fireEvent.click(button('Copy the diff of caddy.md'));
    expect(copied()).toContain('--- a/caddy.md\n+++ b/caddy.md\n@@ -1,4 +1,4 @@\n-a\n+A\n');
  });

  it('draws a rewrite of 100,000 lines bit by bit', async () => {
    const long = (sign: string) =>
      Array.from({ length: 100_000 }, (_, i) => `${sign} ${i}`).join('\n');
    texts.set(6, long('old'));
    texts.set(7, long('new'));
    await open('tab=changes', '.t-del');
    expect(document.querySelectorAll('.t-dl').length).toBeLessThan(520);
    fireEvent.click(button(/^Show more, 199,\d+ changed lines left/));
    expect(document.querySelectorAll('.t-dl').length).toBeGreaterThan(1000);
  });
});

describe('versions', () => {
  it('shows the newest one, and any other by click or arrow, without a step in the history', async () => {
    await openVersions();
    await shows(7);
    expect(rows()[0]?.textContent).toBe(`v7${day(local(11, 1, 12))}, 10:07+1 BMCP`);
    expect(row(7).getAttribute('aria-current')).toBe('true');
    const steps = history.length;
    fireEvent.click(row(4));
    await shows(4);
    expect([heading(), url()]).toEqual(['v4', `/stash/${ID}?tab=versions&v=4`]);
    row(4).focus();
    press('ArrowDown');
    await shows(3);
    expect(document.activeElement).toBe(row(3));
    expect(rows().filter((it) => it.tabIndex === 0)).toEqual([row(3)]);
    expect(history.length).toBe(steps);
  });

  it('loads only where the arrow rests, and a late answer replaces nothing', async () => {
    await openVersions();
    await shows(7);
    let answer = (_: StashVersion) => {};
    mocked.getVersion.mockImplementation((_, n) =>
      n === 4 ? new Promise((done) => (answer = done)) : Promise.resolve(versionOf(n)),
    );
    mocked.getVersion.mockClear();
    row(7).focus();
    press('ArrowDown');
    press('ArrowDown');
    press('ArrowDown');
    await waitFor(() => expect(heading()).toBe('v4'));
    expect(mocked.getVersion.mock.calls.map(([, n]) => n)).toEqual([4, 3]);
    fireEvent.click(row(2));
    await shows(2);
    answer(versionOf(4));
    await new Promise((done) => setTimeout(done, 20));
    expect(lines('add')).toEqual(['Runs 2.2']);
  });

  it('compares with any older version', async () => {
    await openVersions('&v=6');
    await shows(6);
    fireEvent.click(button(/^since v5/));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^v2/ }));
    await waitFor(() => expect(lines('del')).toEqual(['Runs 2.2']));
    expect(url()).toContain('v=2-6');
    fireEvent.click(button(/^since v2/));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /the one before/ }));
    expect(url()).toMatch(/v=6$/);
  });

  it('shows the first version as new', async () => {
    await openVersions('&v=1');
    await waitFor(() => expect(lines('add')).toEqual(['# Caddy', '', 'Runs 2.1']));
    expect(screen.queryByRole('button', { name: /^since/ })).toBeNull();
  });

  it('shows the files of a version and lets one take them', async () => {
    await openVersions('&v=3');
    await shows(3);
    fireEvent.click(button('Whole version'));
    await screen.findByRole('heading', { name: 'Caddy' });
    fireEvent.click(button('Copy caddy.md'));
    expect(copied()).toBe(textOf(3));
    fireEvent.click(button('Source of caddy.md'));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Caddy' })).toBeNull());
    fireEvent.click(button('More for this version'));
    fireEvent.click(screen.getByRole('menuitem', { name: /^Copy version/ }));
    expect(copied()).toBe(textOf(3));
    // Another version stays in this view.
    fireEvent.click(row(5));
    await screen.findByText('Runs 2.5');
  });

  it('restores with one click and takes it back', async () => {
    await openVersions('&v=3');
    await shows(3);
    fireEvent.click(button('Restore'));
    await waitFor(() => expect(heading()).toBe('v8'));
    expect(mocked.restoreVersion).toHaveBeenLastCalledWith(ID, 3);
    expect(screen.getByText('Restored v3 as v8')).toBeTruthy();
    expect(screen.getByText('Current')).toBeTruthy();
    await waitFor(() => expect(row(8)).toBeTruthy());
    fireEvent.click(button('Undo'));
    await screen.findByText('Back to v7');
    expect(mocked.restoreVersion).toHaveBeenLastCalledWith(ID, 7);
    expect(textOf(count)).toBe(textOf(7));
  });

  it('takes nothing back that somebody wrote since', async () => {
    await openVersions('&v=3');
    await shows(3);
    fireEvent.click(button('Restore'));
    await screen.findByText('Restored v3 as v8');
    count = 9;
    fireEvent.click(button('Undo'));
    await screen.findByText('Not undone: v9 was written since');
    expect(mocked.restoreVersion).toHaveBeenCalledTimes(1);
  });

  it('says why a restore failed', async () => {
    mocked.restoreVersion.mockRejectedValue(new Error('Store is locked'));
    await openVersions('&v=3');
    await shows(3);
    fireEvent.click(button('Restore'));
    expect((await screen.findByRole('alert')).textContent).toContain('Store is locked');
    await waitFor(() => expect((button('Restore') as HTMLButtonElement).disabled).toBe(false));
  });

  it('reaches a version far down, and says where the kept ones end', async () => {
    [count, kept] = [500, 300];
    await openVersions('&v=230');
    await shows(230);
    expect(row(230).getAttribute('aria-current')).toBe('true');
    expect(rows()).toHaveLength(300);
    fireEvent.click(row(201));
    await screen.findByText('Runs 2.201');
    expect(screen.getByText('Older versions are no longer kept')).toBeTruthy();
    expect((button('Changes') as HTMLButtonElement).disabled).toBe(true);
  });

  it('loads more rows on the way down', async () => {
    [count, kept] = [250, 300];
    await openVersions();
    expect(rows()).toHaveLength(100);
    fireEvent.scroll(document.querySelector('.sv-list')!);
    await waitFor(() => expect(rows()).toHaveLength(250));
  });

  it('says so when there is no such version', async () => {
    await openVersions('&v=99');
    mocked.getVersion.mockRejectedValue(new ApiHttpError('Version not found', 404));
    fireEvent.click(row(5));
    await screen.findByText('This version is no longer kept');
  });
});

describe('versions on the phone', () => {
  it('shows the list, then the version, and leads back to its row', async () => {
    phone();
    await openVersions();
    expect(heading()).toBeUndefined();
    row(4).focus();
    press('ArrowDown');
    expect(url()).toBe(`/stash/${ID}?tab=versions`);
    fireEvent.click(row(3));
    await shows(3);
    expect(rows()).toHaveLength(0);
    expect(document.activeElement?.textContent).toBe('v3');
    fireEvent.click(button('All versions'));
    await waitFor(() => expect(document.activeElement).toBe(row(3)));
    expect(url()).toBe(`/stash/${ID}?tab=versions`);
  });

  it('leads to the list also from an address with a version', async () => {
    phone();
    await open('tab=versions&v=5', '.sv-pane');
    await shows(5);
    press('Escape');
    await waitFor(() => expect(document.activeElement).toBe(row(5)));
    expect(within(row(5)).getByText('v5')).toBeTruthy();
  });
});

describe('words of the list', () => {
  it('says what the rows tell apart', () => {
    const [old, now] = [itemOf(1), itemOf(2)];
    expect(changeWords(now, old)).toEqual(['+1 B']);
    expect(changeWords({ ...now, file_count: 3, name: 'proxy' }, old)).toEqual([
      '+2 files',
      '+1 B',
      'renamed',
    ]);
    expect(changeWords({ ...now, total_size: 1 }, old)[0]).toBe('−100 B');
    expect(changeWords(old, undefined)).toEqual(['101 B']);
    expect(changeWords(now, undefined)).toEqual([]);
  });

  it('reads the address', () => {
    expect(pickOf('')).toEqual({ from: 0, at: 0 });
    expect(pickOf('7')).toEqual({ from: 0, at: 7 });
    expect([pickOf('5-7'), pickOf('7-5')]).toEqual(Array(2).fill({ from: 5, at: 7 }));
    expect(pickOf('7-7')).toEqual({ from: 0, at: 7 });
  });
});
