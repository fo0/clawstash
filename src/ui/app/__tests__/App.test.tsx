// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiHttpError } from '../../../api';
import App from '../App';
import { useFieldKeys } from '../fieldKeys';
import { useLayer } from '../layers';
import { Link } from '../Link';
import { to, type Route, type SearchRoute, type StashRoute } from '../route';
import { Screen } from '../Screen';
import { FAVORITES_KEY } from '../../../utils/favorites';
import { useApp } from '../store';
import { say } from '../toast';
import { forgetAll, useLoad } from '../useLoad';
import { back, go } from '../useRoute';

vi.mock('../../../api', async (original) => ({
  ...(await original<typeof import('../../../api')>()),
  api: Object.fromEntries(
    [
      'adminCheckSession',
      'adminLogin',
      'adminLogout',
      'listStashes',
      'listTokens',
      'getBackupSettings',
      'getBuildVersion',
    ].map((name) => [name, vi.fn()]),
  ),
}));

const IDS = ['1a', '1b', '1c'];
const Title = ({ route }: { route: Route }) => <Screen title={route.screen}>{null}</Screen>;

// Small screens in place of the real ones: the shell is tested, not they.
vi.mock('../../map/MapScreen', () => ({
  MapScreen: () => {
    const { signOut, favorites } = useApp();
    return (
      <Screen title="Map">
        <div data-scroll="list" data-testid="list">
          {IDS.map((id) => (
            <Link key={id} to={to.stash(id)}>
              Stash {id}
            </Link>
          ))}
        </div>
        <textarea aria-label="Text" />
        <output data-testid="stars">{[...favorites].join()}</output>
        {signOut && <button onClick={() => void signOut()}>Sign out</button>}
      </Screen>
    );
  },
}));
vi.mock('../../stash/StashScreen', () => ({
  StashScreen: ({ route }: { route: StashRoute }) => {
    useLayer(route.tab === 'source', () => go(to.stash(route.id), { instead: true }));
    return (
      <Screen title={`Stash ${route.id}`}>
        <button onClick={back}>Back</button>
      </Screen>
    );
  },
}));
vi.mock('../../search/SearchScreen', () => ({
  SearchScreen: ({ route }: { route: SearchRoute }) => {
    useFieldKeys((event) => {
      if (event.key === 'Enter') go(to.stash('1c'), { hit: true });
    });
    return (
      <Screen title={`Hits for ${route.q}`}>
        <Link hit to={to.stash('1b')}>
          Hit 1b
        </Link>
      </Screen>
    );
  },
}));
vi.mock('../../table/TableScreen', () => ({ TableScreen: Title }));
vi.mock('../../edit/EditScreen', () => ({ EditScreen: Title }));
vi.mock('../../settings/SettingsScreen', () => ({
  SettingsScreen: () => {
    const { error } = useLoad('areas', () => api.listTokens());
    return <Screen title={error ? 'No settings' : 'Settings'}>{null}</Screen>;
  },
}));

const mocked = vi.mocked(api);
const OPEN = { authenticated: true, authRequired: false, scopes: ['read', 'write', 'admin'] };
const SIGNED_IN = { ...OPEN, authRequired: true };
const SIGNED_OUT = { authenticated: false, authRequired: true };

const url = () => location.pathname + location.search;
const field = () => screen.getByRole<HTMLInputElement>('searchbox');
const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });
const press = (key: string, target: Element = document.activeElement ?? document.body) =>
  fireEvent.keyDown(target, { key });
const type = (value: string) => fireEvent.change(field(), { target: { value } });

async function open(address: string, name: string | RegExp = 'Map') {
  history.replaceState(null, '', address);
  render(<App />);
  return heading(name);
}

beforeEach(() => {
  localStorage.clear();
  forgetAll();
  mocked.adminCheckSession.mockResolvedValue(OPEN);
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 89 } as never);
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.getBackupSettings.mockResolvedValue({ unhealthy: false } as never);
  mocked.getBuildVersion.mockResolvedValue({ update_available: false, latest: null } as never);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the way back', () => {
  it('returns to the place and the link it was opened from', async () => {
    await open('/');
    expect(document.activeElement).toBe(document.body);
    screen.getByTestId('list').scrollTop = 120;
    fireEvent.click(screen.getByText('Stash 1b'));
    expect(url()).toBe('/stash/1b');
    const title = await heading('Stash 1b');
    expect(document.activeElement).toBe(title);
    expect(document.title).toBe('Stash 1b · ClawStash');

    press('Escape');
    await heading('Map');
    expect(url()).toBe('/');
    expect(screen.getByTestId('list').scrollTop).toBe(120);
    expect(document.activeElement).toBe(screen.getByText('Stash 1b'));
  });

  it('goes home from a page that was opened directly, and stays there', async () => {
    await open('/stash/1a', 'Stash 1a');
    fireEvent.click(screen.getByText('Back'));
    await heading('Map');
    expect(url()).toBe('/');
    press('Escape');
    expect(url()).toBe('/');
  });

  it('closes what lies on top first', async () => {
    await open('/stash/1a?tab=source', 'Stash 1a');
    press('Escape');
    expect(url()).toBe('/stash/1a');
  });

  it('leaves a click with Ctrl to the browser', async () => {
    await open('/');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    // jsdom would load the page: stop it where the browser would open a tab.
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent(screen.getByText('Stash 1b'), click);
    expect(url()).toBe('/');
  });
});

describe('the search field', () => {
  it('opens the search with the first letter, keeps the focus and leaves no trace', async () => {
    await open('/');
    press('/');
    expect(document.activeElement).toBe(field());
    expect(url()).toBe('/');
    type('k');
    type('ke');
    await heading('Hits for ke');
    expect(field().value).toBe('ke');
    expect(document.activeElement).toBe(field());
    await waitFor(() => expect(url()).toBe('/search?q=ke'));

    fireEvent.click(screen.getByText('Settings'));
    await heading('Settings');
    expect(field().value).toBe('');
    act(() => history.back());
    await heading('Map');
  });

  it('goes back when it is emptied and takes letters typed meanwhile', async () => {
    await open('/');
    field().focus();
    type('a');
    type('');
    type('b');
    await heading('Hits for b');
    expect(field().value).toBe('b');
    type('');
    await heading('Map');
    expect(document.activeElement).toBe(field());
  });

  it('returns to the hit, but only from a hit', async () => {
    await open('/');
    field().focus();
    type('caddy');
    fireEvent.click(await screen.findByText('Hit 1b'));
    await heading('Stash 1b');
    expect(field().value).toBe('');
    press('Escape');
    await heading('Hits for caddy');
    expect(field().value).toBe('caddy');
    expect(document.activeElement).toBe(screen.getByText('Hit 1b'));
    press('Escape');
    await heading('Map');
  });

  it('hands Enter to the hits, and then gives the focus away', async () => {
    await open('/');
    field().focus();
    type('caddy');
    await heading('Hits for caddy');
    press('Enter', field());
    const title = await heading('Stash 1c');
    expect(document.activeElement).toBe(title);
  });

  it('keeps who went into it while a screen was still on its way', async () => {
    await open('/');
    act(() => {
      go(to.edit('1a'));
      field().focus();
    });
    await heading('edit');
    expect(document.activeElement).toBe(field());
  });

  it('opens empty only for a click', async () => {
    await open('/');
    fireEvent.click(field());
    await heading('Hits for');
    press('Escape', field());
    await heading('Map');
  });
});

describe('keys', () => {
  it('rest in a text field and under a dialog', async () => {
    await open('/');
    const text = screen.getByLabelText('Text');
    text.focus();
    press('n');
    press('Escape');
    expect(url()).toBe('/');
    text.blur();

    press('?');
    expect(await screen.findByRole('dialog', { name: 'Keys' })).toBeTruthy();
    press('n');
    expect(url()).toBe('/');
    press('Escape');
    expect(screen.queryByRole('dialog')).toBeNull();
    press('n');
    await heading('new');
    expect(url()).toBe('/new');
  });
});

describe('favorites', () => {
  it('follow what another tab stars', async () => {
    await open('/');
    localStorage.setItem(FAVORITES_KEY, '["1b"]');
    fireEvent(window, new StorageEvent('storage', { key: FAVORITES_KEY }));
    expect(screen.getByTestId('stars').textContent).toBe('1b');
  });
});

describe('the top bar', () => {
  it('says what needs a look', async () => {
    const soon = new Date();
    soon.setDate(soon.getDate() + 5);
    mocked.listTokens.mockResolvedValue({
      tokens: [
        { label: 'nightly', expiresAt: soon.toISOString() },
        { label: 'laptop', expiresAt: null },
      ],
    } as never);
    mocked.getBackupSettings.mockResolvedValue({ unhealthy: true } as never);
    mocked.getBuildVersion.mockResolvedValue({
      update_available: true,
      latest: { commit_date: '2026-12-24T10:00:00Z' },
    } as never);
    await open('/');
    const token = await screen.findByText('Token ends in 5 days');
    expect(token.getAttribute('href')).toBe('/settings/tokens');
    expect(token.title).toMatch(/^Token nightly ends on /);
    expect(screen.getByText('Update').getAttribute('href')).toBe('/settings/about');
    const settings = screen.getByText('Settings');
    expect(settings.className).toContain('ap-dot');
    expect(settings.title).toMatch(/^Backup is failing\n/);
    expect(field().placeholder).toBe('Search 89 stashes');
  });

  it('is quiet without a reason', async () => {
    await open('/');
    expect(screen.queryByText(/Token ends/)).toBeNull();
    expect(screen.getByText('Settings').className).not.toContain('ap-dot');
  });
});

describe('the session', () => {
  it('says what went wrong, signs in, keeps the session and signs out', async () => {
    mocked.adminCheckSession.mockResolvedValue(SIGNED_OUT);
    await open('/', 'Sign in to ClawStash');
    const password = screen.getByLabelText<HTMLInputElement>('Password');
    const send = async (value: string) => {
      fireEvent.change(password, { target: { value } });
      await act(() => Promise.resolve(fireEvent.submit(password.form!)));
    };
    expect(document.activeElement).toBe(password);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Sign in' }).disabled).toBe(true);

    mocked.adminLogin.mockRejectedValueOnce(new ApiHttpError('Invalid password', 401));
    await send('wrong');
    expect(screen.getByText('Invalid password').getAttribute('role')).toBe('alert');
    expect(password.getAttribute('aria-invalid')).toBe('true');
    expect(password.selectionEnd).toBe(5);

    mocked.adminLogin.mockRejectedValueOnce(new ApiHttpError('HTTP 429', 429));
    await send('again');
    expect(screen.getByText(/^Too many attempts/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password.type).toBe('text');

    mocked.adminLogin.mockResolvedValueOnce({ token: 'csa_x', expiresAt: null });
    mocked.adminCheckSession.mockResolvedValue(SIGNED_IN);
    await send('right');
    await heading('Map');
    expect(localStorage.getItem('clawstash_admin_token')).toBe('csa_x');

    fireEvent.click(screen.getByText('Sign out'));
    await heading('Sign in to ClawStash');
    expect(localStorage.getItem('clawstash_admin_token')).toBeNull();
  });

  it('goes along when another tab signs out, and in again', async () => {
    mocked.adminCheckSession.mockResolvedValue(SIGNED_IN);
    localStorage.setItem('clawstash_admin_token', 'csa_x');
    await open('/');
    const elsewhere = (key: string) => fireEvent(window, new StorageEvent('storage', { key }));
    const asked = mocked.adminCheckSession.mock.calls.length;
    elsewhere('clawstash_sort');
    expect(mocked.adminCheckSession).toHaveBeenCalledTimes(asked);

    mocked.adminCheckSession.mockResolvedValue(SIGNED_OUT);
    localStorage.removeItem('clawstash_admin_token');
    act(() => say('Draft kept', { undo: vi.fn() }));
    expect(screen.getByText('Undo')).toBeTruthy();
    elsewhere('clawstash_admin_token');
    await heading('Sign in to ClawStash');
    // It is said, but there is nowhere to go back to.
    expect(screen.getByText('Draft kept')).toBeTruthy();
    expect(screen.queryByText('Undo')).toBeNull();
    expect(screen.queryByText('Settings')).toBeNull();

    mocked.adminCheckSession.mockResolvedValue(SIGNED_IN);
    localStorage.setItem('clawstash_admin_token', 'csa_y');
    elsewhere('clawstash_admin_token');
    await heading('Map');
  });

  it('asks again when the server no longer takes the session', async () => {
    mocked.adminCheckSession.mockResolvedValue(SIGNED_IN);
    await open('/');
    mocked.adminCheckSession.mockResolvedValue(SIGNED_OUT);
    mocked.listTokens.mockRejectedValue(new ApiHttpError('Forbidden', 403));
    fireEvent.click(screen.getByText('Settings'));
    await heading('Sign in to ClawStash');
  });

  it('says that the server does not answer, and asks again', async () => {
    mocked.adminCheckSession.mockRejectedValue(new Error('offline'));
    history.replaceState(null, '', '/');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(mocked.adminCheckSession).toHaveBeenCalledTimes(2));
    expect(screen.getByText('The server does not answer')).toBeTruthy();
    expect(screen.queryByLabelText('Password')).toBeNull();
    mocked.adminCheckSession.mockResolvedValue(OPEN);
    fireEvent.focus(window);
    await heading('Map');
    expect(screen.queryByText('The server does not answer')).toBeNull();
  });
});
