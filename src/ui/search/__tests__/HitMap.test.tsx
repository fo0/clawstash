// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import type { MapLevels, Overview } from '../../../knowledge-types';
import { daysOf, type MapTime } from '../../../map-days';
import { changed, levelsOf, main, overview } from '../../map/__tests__/sample';
import { spanSetting } from '../../map/span';
import App from '../../app/App';
import { isShown } from '../../app/shown';
import { forgetAll } from '../../app/useLoad';
import { answer, hits } from './store';

vi.mock('../../../api', async (original) => ({
  ...(await original<typeof import('../../../api')>()),
  api: Object.fromEntries(
    [
      'adminCheckSession',
      'listStashes',
      'listTokens',
      'getBackupSettings',
      'getBuildVersion',
      'getOverview',
      'getMapLevels',
      'getRelated',
      'searchStashes',
      'getStash',
    ].map((name) => [name, vi.fn()]),
  ),
}));
vi.mock('../../stash/StashScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { StashScreen: () => <Screen title="A stash">{null}</Screen> };
});

const mocked = vi.mocked(api);
const NONE = { mains: [], lines: [], loose: { items: [], more: 0 } };
let size: { width: number; height: number };

/** The map of some hits; within a week only the first of them. */
const found = (cells: number[], more: Partial<MapLevels> = {}, store: Partial<Overview> = {}) => ({
  ...levelsOf((time: MapTime = 0) => {
    const days = daysOf(time);
    const mains = cells.map((cell) => main(cell));
    const total = cells.length;
    const all = overview({ ...NONE, changed: [], changed_total: 0, ended: 0, total, mains });
    if (!days) return { ...all, ...store };
    const window = { days, from: '2026-12-13T10:00:00.000Z', inside: days > 7 ? total : 1 };
    return { ...all, ...store, window, mains: days > 7 ? mains : mains.slice(0, 1) };
  }),
  ...{ match: 'all' as const, ...more },
});
type Ask = (search: string, tag?: string) => MapLevels | Promise<MapLevels>;
const server = (ask: Ask) =>
  mocked.getMapLevels.mockImplementation(async ({ search = '', tag } = {}) => ask(search, tag));

const url = () => decodeURIComponent(location.pathname + location.search);
const field = () => screen.getByRole<HTMLInputElement>('searchbox');
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const view = (name: 'List' | 'Map') => screen.getByRole('button', { name });
const signs = () =>
  [...document.querySelectorAll('.mp-sign:not([hidden]) .mp-name')].map((it) =>
    it.getAttribute('data-key')?.replace(/^.* /, ''),
  );
const inside = () => document.querySelector('.mp-inside > span')?.textContent?.trim();
const time = () => document.querySelector('.mp-span')?.textContent;
const asked = () => mocked.getMapLevels.mock.calls.filter(([query]) => query?.search);
const settled = () =>
  waitFor(() => {
    expect(document.querySelector('.mp-hits')).toBeTruthy();
    expect(document.querySelector('.mp-hits[aria-busy="true"]')).toBeNull();
  });
const pause = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));

async function open(address: string) {
  history.replaceState(null, '', address);
  render(<App />);
  await waitFor(() => expect(isShown()).toBe(true));
}
async function openMap(address = '/search?q=caddy&view=map') {
  await open(address);
  await settled();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  spanSetting.set('auto');
  forgetAll();
  size = { width: 1440, height: 696 };
  vi.stubGlobal('innerWidth', 1440);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion'),
    addEventListener() {},
  }));
  const Watch = class {
    observe() {}
    disconnect() {}
  };
  vi.stubGlobal('ResizeObserver', Watch);
  vi.stubGlobal('IntersectionObserver', Watch);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => size.width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => size.height);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  mocked.adminCheckSession.mockResolvedValue({ authenticated: true, authRequired: false } as never);
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 48 } as never);
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.getBackupSettings.mockResolvedValue({ unhealthy: false } as never);
  mocked.getBuildVersion.mockResolvedValue({ update_available: false, latest: null } as never);
  mocked.getOverview.mockImplementation(async () => overview());
  mocked.getRelated.mockResolvedValue({ ready: true, related: [] } as never);
  mocked.getStash.mockReturnValue(new Promise(() => {}));
  mocked.searchStashes.mockImplementation(async () => answer(hits(1, 3)));
  server(() => found([1, 7, 12]));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('the switch', () => {
  it('leads to the map of the same search and back, with the tag and the focus', async () => {
    await open('/search?q=caddy&tag=proxy');
    await waitFor(() => expect(document.querySelectorAll('.sr-row')).toHaveLength(3));
    expect(view('List').getAttribute('aria-pressed')).toBe('true');
    view('Map').focus();
    fireEvent.click(view('Map'));
    await settled();
    expect(url()).toBe('/search?q=caddy&view=map&tag=proxy');
    expect(asked().at(-1)).toEqual([{ search: 'caddy', tag: 'proxy' }]);
    expect(signs().sort()).toEqual(['m1', 'm12', 'm7']);
    expect(inside()).toBe('3 of 3 stashes');
    await waitFor(() => expect(document.activeElement).toBe(view('Map')));
    view('List').focus();
    fireEvent.click(view('List'));
    await waitFor(() => expect(document.querySelectorAll('.sr-row')).toHaveLength(3));
    expect(url()).toBe('/search?q=caddy&tag=proxy');
    expect(mocked.searchStashes.mock.lastCall![1]).toMatchObject({ tag: 'proxy' });
    await waitFor(() => expect(document.activeElement).toBe(view('List')));
  });

  it('finds the chosen hit again when it leads back to the list', async () => {
    await open('/');
    type('caddy');
    await waitFor(() => expect(document.querySelectorAll('.sr-row')).toHaveLength(3));
    fireEvent.click(document.querySelectorAll('.sr-row')[2]!);
    fireEvent.click(view('Map'));
    await settled();
    fireEvent.click(view('List'));
    await waitFor(() =>
      expect(document.querySelector<HTMLElement>('.sr-row.on')?.dataset.key).toBe('hit a3'),
    );
  });

  it('is there without a hit, and gone without a word', async () => {
    mocked.searchStashes.mockImplementation(async () => answer([]));
    await open('/search?q=caddy');
    await screen.findByRole('heading', { name: 'Nothing for “caddy”' });
    expect(view('Map')).toBeTruthy();
    cleanup();
    await open('/search?view=map');
    expect(screen.queryByRole('button', { name: 'Map' })).toBeNull();
    expect(asked()).toEqual([]);
  });

  it('gives the tag back on the map', async () => {
    await openMap('/search?q=caddy&view=map&tag=proxy');
    fireEvent.click(screen.getByRole('button', { name: 'Remove the tag filter proxy' }));
    await waitFor(() => expect(asked().at(-1)).toEqual([{ search: 'caddy', tag: undefined }]));
    expect(url()).toBe('/search?q=caddy&view=map');
  });
});

describe('the time', () => {
  it('begins with all of it and is not the one of the start page', async () => {
    await openMap();
    expect(time()).toBe('All');
    fireEvent.click(screen.getByRole('button', { name: 'Shorter time' }));
    fireEvent.keyDown(document.body, { key: '+' });
    fireEvent.keyDown(document.body, { key: '-' });
    await waitFor(() => expect(url()).toBe('/search?q=caddy&view=map&days=730'));
    const event = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    act(() => void document.querySelector('.mp-plane')!.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(url()).not.toContain('days=730'));
    expect(url()).toMatch(/&days=\d+$/);
    expect(spanSetting.get()).toBe('auto');
    expect(localStorage.getItem('clawstash_map_span')).not.toMatch(/\d/);
    // One answer holds every time.
    expect(asked()).toHaveLength(1);
  });

  it('is in the address, so a link shows the same', async () => {
    await openMap('/search?q=caddy&view=map&days=7');
    expect([time(), inside(), signs()]).toEqual(['7 days', '1 of 3 stashes', ['m1']]);
    act(() => spanSetting.set('30'));
    expect(time()).toBe('7 days');
  });

  it('says when no hit changed in it', async () => {
    server(() =>
      levelsOf((days) => ({
        ...overview({ ...NONE, changed: [], total: 3, ended: 0 }),
        ...(days
          ? { window: { days: daysOf(days)!, from: '2026-12-13T10:00:00.000Z', inside: 0 } }
          : { mains: [main(1)] }),
      })),
    );
    await openMap('/search?q=caddy&view=map&days=7');
    expect(await screen.findByText('No running hit changed in the last 7 days')).toBeTruthy();
  });
});

describe('while one types', () => {
  it('stays on the map, with tag and time, and asks once for a fast word', async () => {
    await openMap('/search?q=ca&view=map&tag=proxy&days=7');
    let come = () => {};
    server(() => new Promise((done) => (come = () => done(found([2, 3])))));
    for (const text of ['cad', 'cadd', 'caddy']) type(text);
    const isBusy = () => document.querySelector('.mp-hits')!.getAttribute('aria-busy');
    expect(isBusy()).toBe('true');
    await waitFor(() => expect(asked()).toHaveLength(2));
    // The map before stays, and says that it is not the one.
    expect([signs(), isBusy()]).toEqual([['m1'], 'true']);
    await act(async () => come());
    await waitFor(() => expect(signs()).toEqual(['m2']));
    await settled();
    await waitFor(() => expect(url()).toBe('/search?q=caddy&view=map&tag=proxy&days=7'));
    expect(asked().map(([query]) => query!.search)).toEqual(['ca', 'caddy']);
  });

  it('never lets a late answer replace a newer one', async () => {
    const late: Record<string, (value: MapLevels) => void> = {};
    server((search) => new Promise((done) => void (late[search] = done)));
    await open('/search?q=ca&view=map');
    await waitFor(() => expect(late['ca']).toBeTruthy());
    type('caddy');
    await waitFor(() => expect(late['caddy']).toBeTruthy());
    await act(async () => late['caddy']!(found([2])));
    await waitFor(() => expect(signs()).toEqual(['m2']));
    await act(async () => late['ca']!(found([1, 7, 12])));
    await pause(30);
    expect(signs()).toEqual(['m2']);
    await settled();
  });

  it('shows the error, not the map of another search', async () => {
    await openMap();
    server(() => Promise.reject(new Error('no answer')));
    type('caddy x');
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(signs()).toEqual([]);
    server(() => found([2]));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(signs()).toEqual(['m2']));
  });

  it('begins as a list when it is opened anew', async () => {
    await openMap('/search?q=caddy&view=map&tag=proxy&days=7');
    type('');
    await waitFor(() => expect(url()).toBe('/'));
    type('mail');
    await waitFor(() => expect(url()).toBe('/search?q=mail'));
  });
});

describe('a hit', () => {
  it('is reached from the field, and Back leads to the same map and time', async () => {
    await openMap('/search?q=caddy&view=map&days=30');
    field().focus();
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    const sign = document.activeElement as HTMLElement;
    expect(sign.closest('.mp-sign')).toBeTruthy();
    fireEvent.click(sign);
    await waitFor(() => expect(url()).toMatch(/^\/stash\/m\d+$/));
    expect(localStorage.getItem('clawstash_recent_searches')).toBe('["caddy"]');
    act(() => history.back());
    await waitFor(() => expect(url()).toBe('/search?q=caddy&view=map&days=30'));
    await waitFor(() => expect(signs()).toHaveLength(3));
    expect(time()).toBe('30 days');
    await waitFor(() =>
      expect((document.activeElement as HTMLElement).dataset.key).toBe(sign.dataset.key),
    );
    // The way back is over: the switch keeps the focus now.
    view('List').focus();
    fireEvent.click(view('List'));
    await waitFor(() => expect(document.querySelectorAll('.sr-row')).toHaveLength(3));
    await pause(300);
    expect(document.activeElement).toBe(view('List'));
  });

  it('is on the phone what it is elsewhere, below the same switch', async () => {
    size = { width: 390, height: 566 };
    await openMap();
    expect(signs().sort()).toEqual(['m1', 'm12', 'm7']);
    expect(view('Map').getAttribute('aria-pressed')).toBe('true');
    field().focus();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(document.activeElement!.closest('.mp-plane')).toBeTruthy();
  });

  it('stands in rows in a low window, below the same switch', async () => {
    size = { width: 375, height: 380 };
    await openMap();
    await waitFor(() => expect(document.querySelectorAll('.mp-item')).toHaveLength(3));
    expect(view('Map').getAttribute('aria-pressed')).toBe('true');
    field().focus();
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(document.activeElement!.closest('.mp-list')).toBeTruthy();
  });
});

describe('what it says', () => {
  it('when no stash has all words', async () => {
    server((search) => found([1, 7], { match: search === 'caddy' ? 'all' : 'any' }));
    await openMap();
    expect(screen.queryByText('none with all words')).toBeNull();
    type('caddy zzz');
    expect(await screen.findByText('none with all words')).toBeTruthy();
  });

  it('when there is nothing, and when there was no word', async () => {
    server((search) => found([], { match: search === '"' ? undefined : 'any' }));
    await openMap();
    expect(screen.getByRole('heading', { name: 'Nothing for “caddy”' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Time on the map' })).toBeNull();
    type('"');
    expect(await screen.findByText('No word to search for')).toBeTruthy();
  });

  it('when all hits are ended, with the way to them', async () => {
    server(() => found([], {}, { total: 2, ended: 2 }));
    await openMap();
    expect(screen.getByText('All hits are ended')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show the list' }));
    await waitFor(() => expect(url()).toBe('/search?q=caddy'));
  });

  it('nothing of what changed since the last visit', async () => {
    server(() => found([1], {}, { changed: [changed('m1')], changed_total: 1 }));
    await openMap();
    expect(document.querySelector('.mp-bar')!.textContent).not.toContain('changed since');
    expect(screen.queryByRole('button', { name: 'Seen' })).toBeNull();
  });

  it('that the map is being built, and asks again until it is', async () => {
    server(() => ({ ...found([], {}, { total: 3 }), ready: false, levels: [] }));
    await openMap();
    expect(await screen.findByText('Building the map…')).toBeTruthy();
    expect(asked()).toHaveLength(1);
    server(() => found([1, 7, 12]));
    await waitFor(() => expect(signs()).toHaveLength(3), { timeout: 3500 });
    expect(asked()).toHaveLength(2);
    expect(screen.queryByText('Building the map…')).toBeNull();
  });
});
