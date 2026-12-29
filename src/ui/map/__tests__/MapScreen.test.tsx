// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import type { Overview } from '../../../knowledge-types';
import App from '../../app/App';
import { dismiss, getNotices } from '../../app/toast';
import { isShown } from '../../app/shown';
import { forgetAll } from '../../app/useLoad';
import { day } from '../../shared/when';
import { spanSetting } from '../span';
import { changed, leaf, levelsOf, main, overview, SINCE, tie } from './sample';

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
      'setSeen',
    ].map((name) => [name, vi.fn()]),
  ),
}));
vi.mock('../../stash/StashScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { StashScreen: () => <Screen title="A stash">{null}</Screen> };
});
vi.mock('../../table/TableScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { TableScreen: () => <Screen title="Table">{null}</Screen> };
});
const begun = vi.hoisted(() => ({ files: [] as string[] }));
vi.mock('../../edit/EditScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  const { useBegun } = await import('../../app/begin');
  return {
    EditScreen: () => {
      useBegun((it) => {
        if ('files' in it) begun.files = it.files.map(({ name }) => name);
      });
      return <Screen title="New">{null}</Screen>;
    },
  };
});

const mocked = vi.mocked(api);
/** What the server has, and the size of the window. */
let store: Overview;
let size: { width: number; height: number };

const url = () => location.pathname + location.search;
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const link = (name: string | RegExp) => screen.getByRole('link', { name });
const sign = (id: string) => document.querySelector<HTMLElement>(`.mp-sign[data-pick="${id}"]`)!;
const wordsOf = (id: string) => sign(id).textContent;
const count = () => document.querySelector('.mp-count')?.textContent?.trim();
const picked = () => document.querySelector('.mp-picked') !== null;
/** jsdom has no `PointerEvent` with a type. */
const point = (element: Element, pointerType = 'mouse') =>
  fireEvent(
    element,
    Object.assign(new MouseEvent('pointerover', { bubbles: true }), { pointerType }),
  );

async function open(address = '/') {
  history.replaceState(null, '', address);
  render(<App />);
  await waitFor(() => expect(count() ?? document.querySelector('.t-none')).toBeTruthy());
  // The part for pointing and keys comes after the map.
  await waitFor(() => expect(isShown()).toBe(true));
  await act(async () => void (await import('../closer')));
}

beforeEach(() => {
  // The whole store; the times have their own tests.
  spanSetting.set('all');
  localStorage.clear();
  forgetAll();
  store = overview();
  size = { width: 1440, height: 696 };
  begun.files = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => size.width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => size.height);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  mocked.adminCheckSession.mockResolvedValue({ authenticated: true, authRequired: false } as never);
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 48 } as never);
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.getBackupSettings.mockResolvedValue({ unhealthy: false } as never);
  mocked.getBuildVersion.mockResolvedValue({ update_available: false, latest: null } as never);
  mocked.getOverview.mockImplementation(async () => structuredClone(store));
  mocked.getMapLevels.mockImplementation(async () => levelsOf(() => structuredClone(store)));
  mocked.getRelated.mockResolvedValue({ ready: true, related: [] } as never);
  mocked.setSeen.mockResolvedValue({ previous: SINCE } as never);
});
afterEach(() => {
  cleanup();
  Object.values(getNotices()).forEach((it) => it && dismiss(it.id));
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

// First of all: the list is not loaded yet.
it('does not go back and forth where only the lower row would leave the map its room', async () => {
  size = { width: 390, height: 430 };
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('mp-bar') ? 92 : 0;
  });
  await open();
  await waitFor(() => expect(document.querySelector('.mp-list')).toBeTruthy());
  expect(document.querySelector('.mp-plane')).toBeNull();
});

describe('the map', () => {
  it('shows signs with their state, old and new values, and what changed since when', async () => {
    await open();
    expect(document.querySelectorAll('.mp-sign')).toHaveLength(20);
    expect(count()).toBe(`3 changed since ${day(SINCE)}`);
    expect(wordsOf('m0')).toContain('Runs since March on 192.0.2.10.');
    expect(wordsOf('m1')).toContain('Uploadwas 10 MBnow 64 MB');
    expect(link('Caddy in the cellar').getAttribute('href')).toBe(
      '/stash/m1?file=caddy.md&line=12',
    );
    expect(document.querySelector('.mp-foot')!.textContent).toMatch(/^Not on the map.*3 ended$/);
  });

  it('is one stop for Tab; arrows move, Enter opens, Esc lets go', async () => {
    await open();
    const stops = () => document.querySelectorAll('.mp-plane [tabindex="0"]');
    expect(stops()).toHaveLength(1);
    act(() => link('Photo archive in the cellar').focus());
    await waitFor(() => expect(picked()).toBe(true));
    expect(sign('m7').className).toContain('on');
    expect(sign('m1').className).toContain('lit');
    expect(sign('m3').className).toContain('dim');
    press('Escape');
    await waitFor(() => expect(picked()).toBe(false));
    expect(document.activeElement).toBe(link('Photo archive in the cellar'));

    press('ArrowUp');
    expect(document.activeElement).toBe(link('Network in the cellar'));
    expect([...stops()]).toEqual([document.activeElement]);
    fireEvent.click(document.activeElement!);
    await heading('A stash');
    expect(url()).toBe('/stash/m2');
    act(() => history.back());
    await waitFor(() => expect(document.activeElement).toBe(link('Network in the cellar')));
  });

  it('says why stashes belong together, with the reasons of the server', async () => {
    mocked.getRelated.mockResolvedValue({
      ready: true,
      related: [tie('m0', 'both on tape')],
    } as never);
    await open();
    point(sign('m7'));
    await waitFor(() => expect(wordsOf('m0')).toContain('both on tape'));
    expect(mocked.getRelated).toHaveBeenCalledWith('m7');
    expect(wordsOf('m1')).toContain('both on keycloak');
  });

  it('chooses nothing for a finger', async () => {
    await open();
    point(sign('m7'), 'touch');
    expect(picked()).toBe(false);
  });

  it('keeps the focus and draws nothing anew when the same answer comes again', async () => {
    // Else the answer for all times may take over first, and that is the one asked for again.
    mocked.getMapLevels.mockReturnValue(new Promise(() => {}));
    await open();
    act(() => link('Photo archive in the cellar').focus());
    await waitFor(() => expect(picked()).toBe(true));
    const seen = vi.fn();
    const watch = new MutationObserver(seen);
    watch.observe(document.querySelector('.mp-root')!, {
      ...{ subtree: true, childList: true, attributes: true, characterData: true },
    });
    store = { ...store, as_of: '2026-12-20T11:00:00.000Z' };
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(mocked.getOverview).toHaveBeenCalledTimes(2));
    await act(async () => {});
    watch.disconnect();
    expect(seen).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(link('Photo archive in the cellar'));
  });

  it('gives way to the table and keeps its filter in the address', async () => {
    await open('/?view=map&tag=home');
    expect(document.querySelectorAll('.mp-sign')).toHaveLength(20);
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    await heading('Table');
    expect(url()).toBe('/?view=table&tag=home');
  });
});

describe('seen', () => {
  it('is shown at once, up to the moment of the answer, and can be undone', async () => {
    await open();
    const calm = overview({ changed: [], changed_total: 0 });
    store = calm;
    fireEvent.click(screen.getByRole('button', { name: 'Seen' }));
    expect(count()).toMatch(/^43 of 48 stashes/);
    expect(document.querySelector('.mp-sign.hot')).toBeNull();
    expect(mocked.setSeen).toHaveBeenCalledWith('2026-12-20T10:00:00.000Z');
    await screen.findByText('Marked 3 as seen');

    store = overview();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(count()).toBe(`3 changed since ${day(SINCE)}`);
    expect(mocked.setSeen).toHaveBeenLastCalledWith(SINCE);
  });

  it('comes back when the server refuses', async () => {
    mocked.setSeen.mockRejectedValue(new Error('No access'));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Seen' }));
    await screen.findByText('No access');
    await waitFor(() => expect(count()).toBe(`3 changed since ${day(SINCE)}`));
  });
});

describe('without a map', () => {
  it('shows what changed while the map is being built and asks again', async () => {
    const ready = store;
    store = { ...store, ready: false, mains: [], lines: [], loose: { items: [], more: 0 } };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    await screen.findByText('Building the map…');
    expect(count()).toBe(`3 changed since ${day(SINCE)}`);
    expect(document.querySelectorAll('.mp-item')).toHaveLength(3);
    await act(async () => vi.advanceTimersByTimeAsync(2100));
    expect(mocked.getOverview).toHaveBeenCalledTimes(2);
    store = ready;
    await act(async () => vi.advanceTimersByTimeAsync(4100));
    await waitFor(() => expect(document.querySelectorAll('.mp-sign')).toHaveLength(20));
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    // The map itself, not the step beside it.
    expect(mocked.getOverview.mock.calls.filter(([params]) => !params)).toHaveLength(3);
  });

  it('leads to the first stash, or to the ended ones', async () => {
    const nothing = { changed: [], changed_total: 0, mains: [], lines: [] };
    const loose = { items: [], more: 0 };
    store = overview({ ...nothing, loose, total: 0, ended: 0 });
    await open();
    expect(screen.getByText('No stashes yet')).toBeTruthy();
    expect(link('New stash').getAttribute('href')).toBe('/new');
    expect(screen.getByRole('button', { name: 'Table' })).toBeTruthy();
    expect(count()).toBeUndefined();
    cleanup();
    forgetAll();
    store = overview({ ...nothing, loose, total: 1200, ended: 1200 });
    await open();
    expect(count()).toBe('1,200 stashes');
    expect(link('1,200 ended').getAttribute('href')).toBe('/?view=table&only=ended');
  });

  it('says what went wrong and tries again', async () => {
    mocked.getOverview.mockRejectedValueOnce(new Error('Database is locked'));
    history.replaceState(null, '', '/');
    render(<App />);
    await waitFor(() => expect(screen.getAllByText('Database is locked')).not.toHaveLength(0));
    // The other view may still work.
    expect(screen.getByRole('button', { name: 'Table' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(document.querySelectorAll('.mp-sign')).toHaveLength(20));
  });
});

describe('the map on the phone', () => {
  beforeEach(() => {
    size = { width: 390, height: 616 };
  });

  it('has the same signs, all of them in the window, below one row', async () => {
    await open();
    expect(document.querySelectorAll('.mp-sign')).toHaveLength(20);
    expect(document.querySelectorAll('.mp-path').length).toBeGreaterThan(0);
    expect(document.querySelector('.mp-list')).toBeNull();
    const sides = new Set<string>();
    for (const { style } of document.querySelectorAll<HTMLElement>('.mp-sign')) {
      const [left, top, width, height] = [style.left, style.top, style.width, style.height].map(
        parseFloat,
      ) as [number, number, number, number];
      expect(left).toBeGreaterThanOrEqual(10);
      expect(left + width).toBeLessThanOrEqual(380);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top + height).toBeLessThan(564);
      sides.add(left === 10 ? 'left' : left + width === 380 ? 'right' : 'between');
    }
    expect([...sides].sort()).toEqual(['left', 'right']);
    expect(document.querySelector<HTMLElement>('.mp-plane')!.style.height).toBe('564px');
  });

  it('gets what the row above leaves, however high that is', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('mp-bar') ? 92 : 0;
    });
    await open();
    expect(document.querySelector<HTMLElement>('.mp-plane')!.style.height).toBe('524px');
  });

  it('opens a stash with one tap', async () => {
    await open();
    point(sign('m2'), 'touch');
    fireEvent.click(link('Network in the cellar'));
    await heading('A stash');
    expect(url()).toBe('/stash/m2');
    act(() => history.back());
    await waitFor(() => expect(document.querySelectorAll('.mp-sign')).toHaveLength(20));
  });
});

describe('the list of a low window', () => {
  beforeEach(() => {
    size = { width: 375, height: 380 };
  });

  it('has the changes first, then the main stashes, then the names of the others', async () => {
    await open();
    await waitFor(() => expect(document.querySelectorAll('.mp-item')).toHaveLength(22));
    const rows = [...document.querySelectorAll('.mp-item')];
    const names = rows.map((row) => row.querySelector('b')!.textContent);
    expect(names.slice(0, 4)).toEqual(['Caddy', 'Leaf l1', 'Own o1', 'Photo archive']);
    expect(rows[0]!.textContent).toContain('was 10 MBnow 64 MB');
    expect(rows[1]!.textContent).toContain('New ');
    expect(screen.getAllByRole('heading', { level: 2 }).map((it) => it.textContent)).toEqual([
      'Unchanged 19',
      'Not on the map 2',
    ]);
  });

  it('opens a stash with one tap and unfolds what belongs to it', async () => {
    const related = Array.from({ length: 12 }, (_, n) => tie(`t${n}`, 'both on caddy'));
    mocked.getRelated.mockResolvedValue({ ready: true, related } as never);
    await open();
    const more = await screen.findByRole('button', { name: 'What belongs to Caddy' });
    fireEvent.click(more);
    await waitFor(() => expect(document.querySelectorAll('a.mp-tie')).toHaveLength(5));
    expect(more.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '+7' }));
    expect(document.querySelectorAll('a.mp-tie')).toHaveLength(12);

    fireEvent.click(document.querySelector('a.mp-tie')!);
    await heading('A stash');
    act(() => history.back());
    await waitFor(() => expect(document.querySelectorAll('a.mp-tie')).toHaveLength(5));
    fireEvent.click(document.querySelector('.mp-item-link')!);
    expect(url()).toBe('/stash/m1?file=caddy.md&line=12');
  });

  it('gives names and states the direction of their own words', async () => {
    const mains = [main(0, { sign: 'خادم', state: 'يعمل منذ March' })];
    store = overview({ mains, changed: [], changed_total: 0, lines: [] });
    await open();
    await waitFor(() => expect(document.querySelector('.mp-item')).toBeTruthy());
    const texts = document.querySelectorAll('.mp-item-name > b, .mp-item-state, .mp-names > a');
    expect([...texts].map((it) => it.getAttribute('dir')).slice(0, 5)).toEqual(
      Array(5).fill('auto'),
    );
    cleanup();
    size = { width: 1440, height: 696 };
    await open();
    expect(sign('m0').querySelector('.mp-word')!.getAttribute('dir')).toBe('auto');
    const state = [...sign('m0').querySelectorAll('.mp-body .mp-line')];
    expect(state.length).toBeGreaterThan(0);
    expect(state.every((it) => it.closest('[dir="auto"]'))).toBe(true);
  });

  it('says how many more changed than there are rows', async () => {
    const mains = [main(0, { leaves: [leaf('l2')] })];
    store = overview({ mains, changed: [changed('m0')], changed_total: 61 });
    await open();
    await waitFor(() =>
      expect(link('+60 changed').getAttribute('href')).toBe('/?view=table&only=changed'),
    );
  });
});

describe('files on the window', () => {
  const drag = (type: string, types: string[], files: File[] = []) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    return Object.assign(event, { dataTransfer: { types, files, dropEffect: '' } });
  };

  it('begin a new stash', async () => {
    await open();
    const over = drag('dragover', ['Files']);
    fireEvent(sign('m3'), over);
    expect(over.defaultPrevented).toBe(true);
    expect(screen.getByText('New stash from these files')).toBeTruthy();
    fireEvent(sign('m3'), drag('drop', ['Files'], [new File(['# Note'], 'note.md')]));
    await heading('New');
    expect(url()).toBe('/new?as=file');
    expect(begun.files).toEqual(['note.md']);
  });

  it('leave text alone that is dragged into a field', async () => {
    await open();
    const over = drag('dragover', ['text/plain']);
    fireEvent(sign('m3'), over);
    expect(over.defaultPrevented).toBe(false);
    expect(screen.queryByText('New stash from these files')).toBeNull();
  });
});
