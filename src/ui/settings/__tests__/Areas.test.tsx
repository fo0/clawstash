// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import type { BackupSettingsResponse, BackupStatusResponse, Stats } from '../../../types';
import App from '../../app/App';
import { dismiss, getNotices } from '../../app/toast';
import { forgetAll } from '../../app/useLoad';

vi.mock('../../../api', async (original) => {
  const real = await original<typeof import('../../../api')>();
  return {
    ...real,
    api: Object.fromEntries(Object.keys(real.api).map((name) => [name, vi.fn()])),
  };
});
vi.mock('../../map/MapScreen', () => ({ MapScreen: () => <h1>Map</h1> }));
vi.mock('../../table/TableScreen', () => ({ TableScreen: () => null }));
vi.mock('../../stash/StashScreen', () => ({ StashScreen: () => null }));
vi.mock('../../search/SearchScreen', () => ({ SearchScreen: () => null }));
vi.mock('../../edit/EditScreen', () => ({ EditScreen: () => null }));

const mocked = vi.mocked(api);
let backup: BackupSettingsResponse;
let status: BackupStatusResponse;
let stats: Stats;

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const failed = () => getNotices().error?.text;

async function open(address: string) {
  history.replaceState(null, '', address);
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: /./ });
}

const health = { consecutiveFailures: 0, lastRunAt: null, lastRunStatus: null, lastError: null };

beforeEach(() => {
  localStorage.clear();
  forgetAll();
  backup = {
    settings: {
      enabled: false,
      repoOwner: '',
      repoName: '',
      branch: 'main',
      pathPrefix: 'stashes',
      intervalMinutes: 60,
      deleteMode: 'remove',
      commitAuthorName: 'Backup',
      commitAuthorEmail: 'backup@example.com',
      oauthClientId: '',
    },
    connection: null,
    tokenSet: false,
    health,
    unhealthy: false,
    schedulerActive: false,
  };
  status = {
    configured: false,
    enabled: false,
    repoFullName: null,
    branch: 'main',
    intervalMinutes: 60,
    health,
    unhealthy: false,
    states: [],
  };
  stats = {
    totalStashes: 2,
    totalFiles: 3,
    totalBytes: 10,
    topLanguages: [{ language: 'markdown', count: 3 }],
    with_state: 1,
    named_ended: [
      { id: 'a1', name: 'caddy [archived]' },
      { id: 'a2', name: 'keycloak [archived]' },
    ],
    similar_tags: [],
  };
  mocked.adminCheckSession.mockResolvedValue({ authenticated: true, authRequired: false });
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 2 } as never);
  mocked.getBuildVersion.mockResolvedValue({ current: null, latest: null } as never);
  mocked.getMcpTools.mockResolvedValue([] as never);
  mocked.getOpenApiSchema.mockResolvedValue({ paths: {} });
  mocked.getActivity.mockResolvedValue({
    since: '2027-01-01',
    days: [
      { day: '2027-01-01', reads: 7, writes: 2 },
      { day: '2027-01-02', reads: 3, writes: 0 },
    ],
    clients: [{ name: 'atlas', via: 'mcp', reads: 10, writes: 2 }],
    top: [{ id: 'a1', sign: 'caddy', reads: 9 }],
  });
  mocked.getTags.mockResolvedValue([{ tag: 'tool', count: 2 }]);
  mocked.getStats.mockImplementation(async () => stats);
  mocked.getBackupSettings.mockImplementation(async () => backup);
  mocked.getBackupStatus.mockImplementation(async () => status);
  mocked.getBackupLog.mockResolvedValue({ entries: [] });
  mocked.listBackupRepos.mockResolvedValue({ repos: [] });
  mocked.saveBackupSettings.mockImplementation(async (settings) => {
    backup = { ...backup, settings };
    return backup;
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const it of Object.values(getNotices())) if (it) dismiss(it.id);
  vi.clearAllMocks();
});

const connect = (method: 'oauth' | 'pat' = 'pat') => {
  const connection = { method, login: 'octo', connectedAt: '2027-01-01T00:00:00Z' };
  backup = { ...backup, tokenSet: true, connection };
};

describe('backup', () => {
  it('signs in with a code, and waits on while the reader is elsewhere', async () => {
    mocked.startBackupDeviceFlow.mockResolvedValue({
      sessionId: 's',
      userCode: 'ABCD-1234',
      verificationUri: 'https://example.com/device',
      interval: 1,
      expiresIn: 900,
    });
    mocked.pollBackupDeviceFlow
      .mockResolvedValueOnce({ status: 'pending' })
      .mockRejectedValueOnce(new Error('hiccup'))
      .mockImplementationOnce(async () => {
        connect('oauth');
        return { status: 'connected', login: 'octo' };
      });
    await open('/settings/backup');
    await screen.findByLabelText('Client ID');
    expect(button('Sign in')).toHaveProperty('disabled', true);
    type('Client ID', ' client-id-0001 ');
    vi.useFakeTimers();
    click('Sign in');
    await act(() => vi.advanceTimersByTimeAsync(0));
    screen.getByText('ABCD-1234');
    expect(mocked.startBackupDeviceFlow).toHaveBeenCalledWith('client-id-0001');
    expect(screen.getByRole('link', { name: 'Open GitHub' })).toHaveProperty(
      'href',
      'https://example.com/device',
    );
    fireEvent.click(screen.getByRole('link', { name: 'Stashes' }));
    // Never faster than GitHub allows; one lost answer does not end it.
    await act(() => vi.advanceTimersByTimeAsync(4900));
    expect(mocked.pollBackupDeviceFlow).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(10_200));
    expect(mocked.pollBackupDeviceFlow).toHaveBeenCalledTimes(3);
    expect(getNotices().notice?.text).toBe('Backup connected as octo');
  });

  it('connects with a token and keeps it nowhere', async () => {
    mocked.connectBackupPat.mockRejectedValueOnce(new Error('rejected'));
    await open('/settings/backup');
    await screen.findByLabelText('Token');
    type('Token', 'github_pat_1');
    click('Connect');
    await waitFor(() => expect(failed()).toBe('Not connected. rejected'));
    mocked.connectBackupPat.mockImplementationOnce(async () => {
      connect();
      return backup;
    });
    click('Connect');
    await screen.findByText('octo');
    expect(mocked.connectBackupPat).toHaveBeenLastCalledWith('github_pat_1');
    expect(document.body.innerHTML + JSON.stringify(localStorage)).not.toContain('github_pat_1');
    mocked.disconnectBackup.mockResolvedValue({ ...backup, tokenSet: false, connection: null });
    click('Disconnect');
    expect(mocked.disconnectBackup).not.toHaveBeenCalled();
    click('Sure?');
    await screen.findByLabelText('Token');
  });

  it('stages the settings, tests the repository and keeps a draft', async () => {
    connect();
    mocked.listBackupBranches.mockResolvedValue({
      branches: ['main'],
      defaultBranch: 'main',
      canPush: true,
    });
    await open('/settings/backup');
    type((await screen.findByLabelText('Repository')) && 'Repository', 'example');
    expect(button('Save')).toHaveProperty('disabled', true);
    type('Repository', 'example/backup');
    click('Test');
    await screen.findByText('Found, can be written');
    type('Branch', 'other');
    screen.getByText('New, the first run creates it');
    click('On');
    click('24 h');
    expect(mocked.saveBackupSettings).not.toHaveBeenCalled();
    // Out and back: nothing is lost.
    fireEvent.click(screen.getByRole('link', { name: 'Stashes' }));
    await screen.findByText('Map');
    expect(getNotices().notice?.text).toBe('Draft kept');
    act(() => getNotices().notice?.undo?.());
    expect((await screen.findByLabelText<HTMLInputElement>('Branch')).value).toBe('other');
    click('Save');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull());
    expect(mocked.saveBackupSettings).toHaveBeenCalledWith({
      ...backup.settings,
      enabled: true,
      repoOwner: 'example',
      repoName: 'backup',
      branch: 'other',
      intervalMinutes: 1440,
    });
    type('Folder', 'x');
    click('Cancel');
    expect(screen.getByLabelText<HTMLInputElement>('Folder').value).toBe('stashes');
  });

  it('keeps what is typed while a save is on its way', async () => {
    connect();
    let answer = () => {};
    mocked.saveBackupSettings.mockImplementation(async (settings) => {
      await new Promise<void>((resolve) => (answer = resolve));
      backup = { ...backup, settings };
      return backup;
    });
    await open('/settings/backup');
    const value = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;
    await screen.findByLabelText('Branch');
    type('Branch', 'other');
    type('Folder', 'notes');
    click('Save');
    type('Folder', 'notes/new');
    type('Commits as', 'Atlas');
    await act(async () => answer());
    expect([value('Branch'), value('Folder'), value('Commits as')]).toEqual([
      ...['other', 'notes/new', 'Atlas'],
    ]);
    click('Cancel');
    expect([value('Branch'), value('Folder'), value('Commits as')]).toEqual([
      ...['other', 'notes', 'Backup'],
    ]);
  });

  it('shows a failing run on the tile and in the bar', async () => {
    connect();
    status = { ...status, configured: true, repoFullName: 'example/backup' };
    await open('/settings');
    const tile = await screen.findByRole('region', { name: 'GitHub backup' });
    await within(tile).findByText('0 of 2 backed up');
    mocked.triggerBackupSync.mockImplementation(async () => {
      const error = 'GitHub API GET /repos/example/backup failed (403): No access';
      status = {
        ...status,
        unhealthy: true,
        health: { ...health, consecutiveFailures: 3, lastError: error },
      };
      backup = { ...backup, unhealthy: true };
      return { status: 'error', message: error, synced: 0, removed: 0, commitSha: null };
    });
    fireEvent.click(within(tile).getByRole('button', { name: 'Back up now' }));
    const alert = await within(tile).findByRole('alert');
    expect(alert.textContent).toContain('3 runs in a row failed');
    expect(within(alert).getByText('No access (403)').title).toContain('GitHub API');
    await screen.findByTitle(/Backup is failing/);
    // It is seen here already.
    expect(getNotices().error).toBeNull();
  });

  it('names the stash that failed while the others were written', async () => {
    const says = 'GitHub API POST /repos/example/backup/git/trees failed (422): Not valid';
    const message = `1 of 2 stashes failed. caddy: ${says}`;
    const entry = {
      ...{ run_id: 'r', trigger: 'scheduled', action: 'create', commit_sha: null },
      ...{ started_at: '2027-01-01T12:00:00Z', finished_at: '2027-01-01T12:00:01Z' },
    };
    mocked.getBackupLog.mockResolvedValue({
      entries: [
        { ...entry, id: '1', stash_id: 'a1', stash_name: 'caddy', status: 'error', message: says },
        { ...entry, id: '2', stash_id: 'a2', stash_name: 'keycloak', status: 'success' },
        { ...entry, id: '3', stash_id: null, stash_name: null, status: 'error', message },
      ],
    } as never);
    await open('/settings/backup');
    const run = await screen.findByRole('button', { name: '1 of 2 failed' });
    expect(run.title).toBe(message);
    fireEvent.click(run);
    const row = (name: string) => screen.getByRole('link', { name }).closest('li')?.textContent;
    expect([row('caddy'), row('keycloak')]).toEqual(['caddy Not valid (422)', 'keycloak']);
  });
});

describe('agents', () => {
  it('reads each day with the arrow keys and links to what was read', async () => {
    await open('/settings/agents');
    const chart = await screen.findByRole('slider', { name: /^Reads per day/ });
    const day = () => chart.getAttribute('aria-valuetext');
    expect(day()).toMatch(/^2 Jan.*: 3 reads, 0 writes$/);
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(day()).toMatch(/^1 Jan.*: 7 reads, 2 writes$/);
    expect(screen.getByRole('link', { name: 'caddy' }).getAttribute('href')).toContain('/stash/a1');
    click('90 days');
    await waitFor(() => expect(mocked.getActivity).toHaveBeenLastCalledWith(90));
  });
});

describe('storage', () => {
  const choose = (name: string, size = 3) => {
    const file = new File(['x'.repeat(size)], name);
    fireEvent.change(screen.getByLabelText('Export to import'), { target: { files: [file] } });
    return file;
  };

  it('imports in two steps and says what came', async () => {
    await open('/settings/storage');
    await screen.findByRole('button', { name: 'Import' });
    choose('notes.txt');
    screen.getByText('Not a ZIP file');
    expect(screen.queryByRole('button', { name: 'Replace all' })).toBeNull();
    const file = choose('old.zip');
    screen.getByText(/Replaces all 2 stashes.*no undo/);
    expect(mocked.importData).not.toHaveBeenCalled();
    click('Cancel');
    expect(document.activeElement).toBe(button('Import'));
    choose('old.zip');
    mocked.importData.mockRejectedValueOnce(new Error('No stash data found in ZIP file'));
    click('Replace all');
    await screen.findByText('No stash data found in ZIP file');
    choose('new.zip');
    mocked.importData.mockResolvedValue({
      message: '',
      imported: {
        stashes: 5,
        files: 6,
        versions: 7,
        versionFiles: 7,
        links: 1,
        places: 0,
        skipped: { links: 1, places: 0 },
      },
    });
    const before = mocked.getStats.mock.calls.length;
    click('Replace all');
    await screen.findByText(/5 stashes, 6 files, 7 versions, 1 link, 0 places/);
    screen.getByText(/^Left out.*1 link$/);
    expect(mocked.getStats.mock.calls.length).toBeGreaterThan(before);
    expect(file.name).toBe('old.zip');
  });

  it('archives what is named as ended, and Undo brings back only that', async () => {
    mocked.archiveStash.mockImplementation(async (id, on) => {
      if (id === 'a2' && on) throw new Error('gone');
      return {} as never;
    });
    await open('/settings/storage');
    fireEvent.click(await screen.findByRole('button', { name: 'Archive 2' }));
    expect(mocked.archiveStash).not.toHaveBeenCalled();
    click('Archive 2?');
    await waitFor(() => expect(getNotices().notice?.text).toBe('Archived 1 stash'));
    expect(failed()).toBe('1 of 2 not archived. gone');
    await act(async () => getNotices().notice?.undo?.());
    expect(mocked.archiveStash.mock.calls.slice(2)).toEqual([['a1', false]]);
  });

  it('offers a reader without admin nothing that changes the store', async () => {
    const reader = { authenticated: true, authRequired: true, scopes: ['read'] } as never;
    mocked.adminCheckSession.mockResolvedValue(reader);
    await open('/settings/storage');
    await screen.findByText('All tags');
    expect(screen.queryByRole('button', { name: /^(Export|Import|Archive)/ })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: /^GitHub backup/ }));
    await screen.findByText('Last runs');
    expect(screen.queryByText('Connection')).toBeNull();
    expect(mocked.getBackupSettings).not.toHaveBeenCalled();
  });
});
