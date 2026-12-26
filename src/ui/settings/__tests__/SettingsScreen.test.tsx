// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiHttpError } from '../../../api';
import { CreateTokenSchema } from '../../../server/validation';
import type { TokenListItem, VersionResponse } from '../../../types';
import App from '../../app/App';
import { dismiss, getNotices } from '../../app/toast';
import { forgetAll } from '../../app/useLoad';
import { dayBeside } from '../About';

vi.mock('../../../api', async (original) => {
  const real = await original<typeof import('../../../api')>();
  return {
    ...real,
    api: Object.fromEntries(Object.keys(real.api).map((name) => [name, vi.fn()])),
  };
});
// The other screens are not what is tested here.
vi.mock('../../map/MapScreen', () => ({ MapScreen: () => <h1>Map</h1> }));
vi.mock('../../table/TableScreen', () => ({ TableScreen: () => null }));
vi.mock('../../stash/StashScreen', () => ({ StashScreen: () => null }));
vi.mock('../../search/SearchScreen', () => ({ SearchScreen: () => null }));
vi.mock('../../edit/EditScreen', () => ({ EditScreen: () => null }));

const mocked = vi.mocked(api);
const DAY = 86_400_000;
const SECRET = 'cs_shown_once';
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
let tokens: TokenListItem[];
const version = {
  current: { version: 'v20270101-1200', commit_sha: 'aaaaaaa', build_date: inDays(-9), branch: '' },
  latest: { commit_sha: 'bbbbbbb', commit_date: inDays(-1), commit_message: 'feat: new map' },
  update_available: true,
  upgrade: {
    image: '',
    instructions: 'Run `docker compose pull` and then restart.',
    compare_url: null,
    changelog_url: 'https://example.com/changes',
  },
  github_url: 'https://example.com/repo',
  checked_at: inDays(0),
} satisfies VersionResponse;

const url = () => location.pathname;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const row = (label: string) => screen.getByText(label, { selector: '.se-who > b' }).closest('li')!;
const failed = () => getNotices().error?.text;
const copied = () => vi.mocked(navigator.clipboard.writeText).mock.lastCall?.[0];

async function open(address: string) {
  history.replaceState(null, '', address);
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: /./ });
}

beforeEach(() => {
  localStorage.clear();
  forgetAll();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  tokens = [
    {
      id: 'old',
      label: 'nightly',
      tokenPrefix: 'cs_0001',
      scopes: ['read'],
      createdAt: inDays(-25),
      expiresAt: inDays(5),
    },
    {
      id: 'open',
      label: 'laptop',
      tokenPrefix: 'cs_0002',
      scopes: ['read', 'mcp'],
      createdAt: inDays(-3),
      expiresAt: null,
    },
  ];
  mocked.adminCheckSession.mockResolvedValue({ authenticated: true, authRequired: false });
  mocked.listTokens.mockImplementation(async () => ({ tokens: [...tokens] }));
  mocked.createToken.mockImplementation(async (label, scopes, days) => {
    const expiresAt = days ? inDays(days) : null;
    const made = { id: 'made', label: label ?? '', scopes: scopes ?? [], expiresAt };
    tokens = [{ ...made, tokenPrefix: 'cs_0003', createdAt: inDays(0) }, ...tokens];
    return { ...made, token: SECRET };
  });
  mocked.deleteToken.mockImplementation(async (id) => {
    tokens = tokens.filter((token) => token.id !== id);
  });
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 3 } as never);
  mocked.getStats.mockResolvedValue({
    totalStashes: 3,
    totalFiles: 4,
    totalBytes: 10,
    topLanguages: [],
  });
  mocked.getTags.mockResolvedValue([]);
  mocked.getBackupLog.mockResolvedValue({ entries: [] });
  mocked.getActivity.mockResolvedValue({
    since: inDays(-6),
    days: [{ day: '2027-01-01', reads: 7, writes: 2 }],
    clients: [],
    top: [],
  } as never);
  mocked.getBackupStatus.mockResolvedValue({
    configured: false,
    repoFullName: null,
    health: { lastError: null, lastRunAt: null, consecutiveFailures: 0 },
    states: [],
  } as never);
  mocked.getBackupSettings.mockResolvedValue({ unhealthy: false } as never);
  mocked.getBuildVersion.mockResolvedValue(version);
  mocked.getMcpTools.mockResolvedValue([{ name: 'read_stash', description: '' }] as never);
  mocked.getMcpSpec.mockResolvedValue('# spec' as never);
  mocked.getOpenApiSchema.mockResolvedValue({
    paths: { '/api/health': { get: { summary: 'Health', tags: ['System'], security: [] } } },
  });
});
afterEach(() => {
  cleanup();
  for (const it of Object.values(getNotices())) if (it) dismiss(it.id);
  vi.clearAllMocks();
});

describe('the board', () => {
  it('opens an area in place, and Back and Esc close it again', async () => {
    await open('/settings');
    fireEvent.click(await screen.findByRole('link', { name: 'Open REST' }));
    expect(url()).toBe('/settings/rest');
    await screen.findByRole('heading', { level: 1, name: 'REST' });
    // From area to area is one step, not a trail.
    fireEvent.click(screen.getByRole('link', { name: /^General/ }));
    expect(url()).toBe('/settings/general');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await screen.findByRole('link', { name: 'Open REST' });
    expect(url()).toBe('/settings');
  });

  it('says of a tile alone that it could not load, and tries again', async () => {
    mocked.getOpenApiSchema.mockRejectedValueOnce(new Error('down'));
    await open('/settings');
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('Could not load')).toBeNull());
    expect(screen.getByText('1 call')).toBeTruthy();
  });
});

describe('tokens', () => {
  it('takes no focus when the page is opened, and gives it on when its place is gone', async () => {
    await open('/settings/tokens');
    const add = await screen.findByRole('button', { name: 'New token' });
    await waitFor(() => expect(row('nightly')).toBeTruthy());
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(add);
    screen.getByLabelText('Label').focus();
    fireEvent.click(button('Cancel'));
    await waitFor(() => expect(document.activeElement).toBe(button('New token')));
  });

  it('creates one and shows its value once', async () => {
    await open('/settings/tokens');
    fireEvent.click(await screen.findByRole('button', { name: 'New token' }));
    expect(button('Create')).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: ' runner ' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'write' }));
    fireEvent.click(button('No end'));
    fireEvent.click(button('Create'));
    await screen.findByText(SECRET);
    expect(mocked.createToken).toHaveBeenCalledWith('runner', ['read', 'write', 'mcp'], null);
    fireEvent.click(button('Copy'));
    expect(copied()).toBe(SECRET);
    fireEvent.click(button('Copy prompt for agent'));
    expect(copied()).toContain(SECRET);
    fireEvent.click(button('Done'));
    expect(screen.queryByText(SECRET)).toBeNull();
    await waitFor(() => expect(row('runner')).toBeTruthy());
  });

  it('asks only for what the server takes', async () => {
    await open('/settings/tokens');
    fireEvent.click(await screen.findByRole('button', { name: 'New token' }));
    const takes = (input: object) =>
      CreateTokenSchema.safeParse({ scopes: ['read'], label: 'a', ...input }).success;
    const { maxLength } = screen.getByLabelText<HTMLInputElement>('Label');
    expect(takes({ label: 'x'.repeat(maxLength) })).toBe(true);
    expect(takes({ label: 'x'.repeat(maxLength + 1) })).toBe(false);

    const terms = within(screen.getByRole('group', { name: 'Ends after' })).getAllByRole('button');
    expect(terms.length).toBeGreaterThan(1);
    for (const { textContent } of terms) {
      fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'runner' } });
      fireEvent.click(button(textContent));
      fireEvent.click(button('Create'));
      await screen.findByText(SECRET);
      expect(takes({ expiresInDays: mocked.createToken.mock.lastCall![2] })).toBe(true);
      fireEvent.click(button('Done'));
      fireEvent.click(await screen.findByRole('button', { name: 'New token' }));
    }
  });

  it('renews one with label, scopes and term, then revokes the old one', async () => {
    await open('/settings');
    fireEvent.click(await screen.findByRole('button', { name: /^Renew/ }));
    await screen.findByText(SECRET);
    expect(url()).toBe('/settings/tokens');
    expect(mocked.createToken).toHaveBeenCalledWith('nightly', ['read'], 30);
    expect(mocked.deleteToken).not.toHaveBeenCalled();
    fireEvent.click(button('Revoke the old one'));
    expect(mocked.deleteToken).not.toHaveBeenCalled();
    fireEvent.click(button('Click again'));
    await waitFor(() => expect(mocked.deleteToken).toHaveBeenCalledWith('old'));
    // The new value is still there to copy.
    await waitFor(() => expect(screen.queryByText('Revoke the old one')).toBeNull());
    expect(screen.getByText(SECRET)).toBeTruthy();
  });

  it('keeps the value for a reader who left before it came, until it was shown', async () => {
    await open('/settings');
    const made = await mocked.createToken.getMockImplementation()!('nightly', ['read'], 30);
    let answer = (_: typeof made) => {};
    mocked.createToken.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(await screen.findByRole('button', { name: 'Renew' }));
    fireEvent.click(screen.getByRole('link', { name: 'Stashes' }));
    await screen.findByText('Map');
    await act(async () => answer(made));
    expect(url()).toBe('/');
    const settings = screen.getAllByRole('link', { name: /Settings/ })[0]!;
    fireEvent.click(settings);
    fireEvent.click(await screen.findByRole('link', { name: 'Copy nightly' }));
    expect(await screen.findByText(SECRET)).toBeTruthy();
    // Seen once, it is gone with the settings.
    fireEvent.click(screen.getByRole('link', { name: 'Stashes' }));
    await screen.findByText('Map');
    fireEvent.click(settings);
    await screen.findByRole('link', { name: 'Open REST' });
    expect(screen.queryByRole('link', { name: 'Copy nightly' })).toBeNull();
  });

  it('revokes with the second click', async () => {
    await open('/settings/tokens');
    await screen.findByText('laptop');
    const revoke = within(row('laptop')).getByRole('button', { name: 'Revoke laptop cs_0002' });
    fireEvent.click(revoke);
    expect(mocked.deleteToken).not.toHaveBeenCalled();
    fireEvent.click(revoke);
    await waitFor(() => expect(screen.queryByText('laptop')).toBeNull());
    expect(mocked.deleteToken).toHaveBeenCalledWith('open');
  });

  it('keeps what was typed when the server refuses', async () => {
    mocked.createToken.mockRejectedValueOnce(new ApiHttpError('Server down', 500));
    await open('/settings/tokens');
    fireEvent.click(await screen.findByRole('button', { name: 'New token' }));
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'runner' } });
    fireEvent.click(button('Create'));
    await waitFor(() => expect(failed()).toContain('Token not created'));
    expect(screen.getByLabelText<HTMLInputElement>('Label').value).toBe('runner');
  });

  it('asks nothing and offers nothing without the admin scope', async () => {
    const reader = { authenticated: true, authRequired: true, scopes: ['read'] };
    mocked.adminCheckSession.mockResolvedValue(reader);
    await open('/settings');
    await screen.findByText('Admin only');
    expect(screen.queryByRole('link', { name: 'Open Tokens' })).toBeNull();
    expect(screen.queryByText('New token')).toBeNull();
    expect(mocked.listTokens).not.toHaveBeenCalled();
    expect(mocked.getBackupSettings).not.toHaveBeenCalled();
  });
});

describe('about', () => {
  it('says what is new and how to get it', async () => {
    await open('/settings/about');
    expect(await screen.findByText('feat: new map')).toBeTruthy();
    fireEvent.click(button(/docker compose pull/));
    expect(copied()).toBe('docker compose pull');
    expect(screen.queryByText('Sign out')).toBeNull();
  });

  it('tells two builds of one day apart', () => {
    const now = new Date(2026, 11, 26, 20).getTime();
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 5).toISOString();
    expect(dayBeside(at(26, 9), at(26, 14), now)).toBe('26 Dec, 09:05');
    expect(dayBeside(at(25, 9), at(26, 14), now)).toBe('25 Dec');
    expect(dayBeside(at(25, 9), null, now)).toBe('25 Dec');
  });

  it('signs out where there is a session', async () => {
    mocked.adminCheckSession.mockResolvedValue({
      authenticated: true,
      authRequired: true,
      scopes: ['read', 'write', 'admin'],
    });
    mocked.adminLogout.mockResolvedValue(undefined as never);
    await open('/settings/about');
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(mocked.adminLogout).toHaveBeenCalled());
  });
});

describe('general', () => {
  const kept = () => ['clawstash_theme', 'clawstash_start'].map((key) => localStorage.getItem(key));
  // What an earlier test chose is known without the storage, too.
  beforeEach(() => {
    localStorage.setItem('clawstash_theme', 'dark');
    localStorage.setItem('clawstash_start', 'map');
  });
  const pressed = (name: string) => button(name).getAttribute('aria-pressed');

  it('stages theme and start until Save', async () => {
    await open('/settings/general');
    expect(screen.queryByText('Save')).toBeNull();
    fireEvent.click(button('Light'));
    fireEvent.click(button('Table'));
    expect(kept()).toEqual(['dark', 'map']);
    expect(document.documentElement.classList.contains('t-light')).toBe(false);
    fireEvent.click(button('Cancel'));
    expect(pressed('Dark')).toBe('true');

    fireEvent.click(button('Light'));
    fireEvent.click(button('Table'));
    fireEvent.click(button('Save'));
    expect(kept()).toEqual(['light', 'table']);
    expect(document.documentElement.classList.contains('t-light')).toBe(true);
    expect(screen.queryByText('Save')).toBeNull();
  });

  it('drops a choice that is left behind, or taken back', async () => {
    await open('/settings/general');
    fireEvent.click(button('Light'));
    fireEvent.click(button('Dark'));
    expect(screen.queryByText('Save')).toBeNull();
    fireEvent.click(button('Light'));
    fireEvent.click(screen.getByRole('link', { name: 'All settings' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Open General' }));
    expect(pressed('Dark')).toBe('true');
    expect(screen.queryByText('Save')).toBeNull();
    expect(kept()).toEqual(['dark', 'map']);
  });
});
