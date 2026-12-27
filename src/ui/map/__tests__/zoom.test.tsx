// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import type { Overview } from '../../../knowledge-types';
import App from '../../app/App';
import { isShown } from '../../app/shown';
import { dismiss, getNotices } from '../../app/toast';
import { forgetAll, refresh } from '../../app/useLoad';
import { day } from '../../shared/when';
import { AUTO, daysOf, type MapTime } from '../../../map-days';
import { SPANS, spanSetting } from '../span';
import { changed, leaf, levelsOf, main, overview, SINCE } from './sample';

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

const mocked = vi.mocked(api);
const NONE = { mains: [], lines: [], loose: { items: [], more: 0 } };
/** What the server has within the last seven days. */
let within7: Partial<Overview>;
let news: Overview['changed'];
let size: { width: number; height: number };
/** Most tests ask what is there in the end; how it gets there: `zoom/__tests__`. */
let still: boolean;

function answer(time: MapTime = 0): Overview {
  const days = daysOf(time);
  const all = overview({ changed: news, changed_total: news.length });
  if (!days) return all;
  const window = {
    ...{ days, from: '2026-12-13T10:00:00.000Z', inside: 12 },
    ...(time === AUTO && { older: 3 }),
  };
  if (days < 7) {
    return { ...all, ...NONE, window: { days, from: '2026-12-19T10:00:00.000Z', inside: 0 } };
  }
  return days > 7 ? { ...all, window } : { ...all, ...NONE, window, ...within7 };
}

const plane = () => document.querySelector('.mp-plane')!;
/** Those of other times are there too, but hidden. */
const signs = () => document.querySelectorAll('.mp-sign:not([hidden])').length;
const hot = () => document.querySelectorAll('.mp-sign.hot:not([hidden])').length;
const inside = () => document.querySelector('.mp-inside > span')?.textContent?.trim();
const time = () => document.querySelector('.mp-span')!.textContent;
const foot = () => document.querySelector('.mp-foot:not([hidden])')?.textContent;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
const asked = () => mocked.getOverview.mock.calls.map(([params]) => params?.days ?? 'all');
const settled = () =>
  waitFor(() =>
    expect(
      document.querySelector('.mp-root[aria-busy="true"], .mp-plane[aria-busy="true"]'),
    ).toBeNull(),
  );
/** As the browser does it: React cannot take back what `onWheel` hears. */
const wheel = (deltaY: number, more: WheelEventInit = {}, element = plane()) => {
  const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, ...more });
  act(() => void element.dispatchEvent(event));
  return event;
};
const rest = (ms = 150) =>
  act(async () => void (await new Promise((done) => setTimeout(done, ms))));

async function open() {
  history.replaceState(null, '', '/');
  render(<App />);
  await waitFor(() => expect(isShown()).toBe(true));
  await act(async () => void (await import('../closer')));
  await settled();
  // The other times come once the browser is idle, and are worked out in steps.
  await rest(200);
}
/** With the picture of every time: here the last ones are empty. */
async function openAll() {
  await open();
  await waitFor(() => expect(document.querySelector('.mp-calm')).toBeTruthy());
}

beforeEach(() => {
  // The setting also remembers without the storage, and most tests begin with all of it.
  spanSetting.set('all');
  localStorage.clear();
  forgetAll();
  within7 = { mains: [main(1), main(7)] };
  news = [changed('m1', { at: '2026-12-18T10:00:00.000Z' }), changed('o1', { sign: 'Own o1' })];
  size = { width: 1440, height: 696 };
  still = true;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion') && still,
    addEventListener() {},
  }));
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
  mocked.getOverview.mockImplementation(async (params) => answer(params?.days));
  mocked.getMapLevels.mockImplementation(async () => levelsOf(answer));
  mocked.getRelated.mockResolvedValue({ ready: true, related: [] } as never);
  mocked.setSeen.mockResolvedValue({ previous: SINCE } as never);
});
afterEach(() => {
  cleanup();
  Object.values(getNotices()).forEach((it) => it && dismiss(it.id));
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('the time the map looks at', () => {
  it('is asked for alone at first, and every other one once that is drawn', async () => {
    let come = () => {};
    mocked.getMapLevels.mockReturnValue(
      new Promise((done) => (come = () => done(levelsOf(answer)))),
    );
    await open();
    expect(mocked.getOverview.mock.calls[0]).toEqual([]);
    expect([asked(), mocked.getMapLevels.mock.calls.length]).toEqual([['all'], 1]);
    expect(button('Longer time').ariaDisabled).toBe('true');
    expect([time(), inside()]).toEqual(['All', '43 of 48 stashes']);
    expect(document.querySelectorAll('.mp-sign[hidden]')).toHaveLength(0);
    await act(async () => come());
    await waitFor(() => expect(document.querySelector('.mp-calm')).toBeTruthy());
    for (const span of SPANS) act(() => spanSetting.set(span));
    expect([time(), signs()]).toEqual(['1 day', 0]);
    // Nothing is asked for on the way.
    expect([asked(), mocked.getMapLevels.mock.calls.length]).toEqual([['all'], 1]);
  });

  it('is the automatic one until another is chosen, also after the older setting', async () => {
    vi.resetModules();
    localStorage.setItem('clawstash_map_days', 'all');
    const { askOf, spanSetting: fresh } = await import('../span');
    expect(fresh.get()).toBe('auto');
    await askOf(fresh.get())();
    expect(asked()).toEqual(['auto']);
    fresh.set('all');
    expect(fresh.get()).toBe('all');
    expect(localStorage.getItem('clawstash_map_span')).toBe('all');
  });

  it('says what the automatic one is and how much it holds', async () => {
    spanSetting.set('auto');
    await openAll();
    expect(asked()).toEqual(['auto']);
    expect([time(), inside()]).toEqual(['Auto', '12 of 48 stashes']);
    expect(document.querySelector('.mp-bar [aria-live]')!.textContent).toBe(
      'Auto: 12 of 48 stashes',
    );
    fireEvent.click(button('Longer time'));
    expect([spanSetting.get(), time()]).toEqual(['730', '2 years']);
    fireEvent.click(button('Longer time'));
    expect(spanSetting.get()).toBe('all');
  });

  it('is kept, and the next visit begins with it', async () => {
    localStorage.setItem('clawstash_map_span', '30');
    await open();
    expect(asked()).toEqual([30]);
    expect(inside()).toBe('12 of 48 stashes');
    fireEvent.click(button('Shorter time'));
    expect(localStorage.getItem('clawstash_map_span')).toBe('7');
  });

  it('goes on with the wheel', async () => {
    spanSetting.set('90');
    await openAll();
    expect(wheel(-100).defaultPrevented).toBe(true);
    // From 90 to 10 days the picture is the same here, and nobody turns for nothing.
    expect([spanSetting.get(), signs()]).toEqual(['7', 2]);
    wheel(100);
    expect([spanSetting.get(), signs()]).toEqual(['10', 20]);
    // Small steps add up, and three lines are a turn too.
    await rest();
    for (let n = 0; n < 6; n++) wheel(-10);
    expect(spanSetting.get()).toBe('7');
    await rest();
    wheel(3, { deltaMode: 1 });
    expect(spanSetting.get()).toBe('10');
  });

  it('leaves the wheel alone that zooms the page, goes sideways or has a menu open', async () => {
    spanSetting.set('90');
    await open();
    for (const event of [{ ctrlKey: true }, { metaKey: true }, { deltaX: 300 }]) {
      expect(wheel(-200, event).defaultPrevented).toBe(false);
    }
    fireEvent.click(button('Changed within: 90 days'));
    wheel(-200);
    act(() => void press('+'));
    expect(spanSetting.get()).toBe('90');
  });

  it('lets a resting pointer choose nothing in the next picture', async () => {
    await openAll();
    const picked = () => document.querySelector('.mp-picked') !== null;
    const point = (type: string, clientX: number) =>
      fireEvent(
        document.querySelector('.mp-sign[data-pick="m1"]')!,
        Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerType: 'mouse' }),
      );
    // The wheel says where the pointer is, though it never moved.
    wheel(-100, { clientX: 400 });
    point('pointerover', 402);
    expect(picked()).toBe(false);
    point('pointermove', 420);
    expect(picked()).toBe(true);
    wheel(-100, { clientX: 420 });
    expect(picked()).toBe(false);
    // The picture has moved under it, and the hand on the wheel shakes.
    point('pointerover', 420);
    point('pointermove', 425);
    expect(picked()).toBe(false);
    point('pointermove', 440);
    expect(picked()).toBe(true);
  });

  it('goes by + and - from name to name, and stays at the ends', async () => {
    await open();
    act(() => void press('-'));
    expect(spanSetting.get()).toBe('all');
    act(() => void press('+'));
    expect(spanSetting.get()).toBe('730');
    act(() => void press('='));
    expect(spanSetting.get()).toBe('auto');
    act(() => void press('+'));
    expect(spanSetting.get()).toBe('90');
    act(() => spanSetting.set('45'));
    act(() => void press('-'));
    expect(spanSetting.get()).toBe('90');
    act(() => spanSetting.set('1'));
    act(() => void press('+'));
    expect(spanSetting.get()).toBe('1');
  });

  it('can be chosen in a menu', async () => {
    await openAll();
    fireEvent.click(button('Changed within: All'));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitemradio');
    expect(items.map((it) => [it.textContent, it.ariaChecked])).toEqual([
      ['All', 'true'],
      ['2 years', 'false'],
      ['AutoRecent first, filled up with older', 'false'],
      ...['90 days', '30 days', '7 days', '1 day'].map((name) => [name, 'false']),
    ]);
    fireEvent.click(items[5]!);
    expect(signs()).toBe(2);
    expect(document.activeElement).toBe(button('Changed within: 7 days'));
  });

  it('keeps the picture until the next one is there', async () => {
    let come = () => {};
    mocked.getMapLevels.mockReturnValue(
      new Promise((done) => (come = () => done(levelsOf(answer)))),
    );
    await open();
    act(() => spanSetting.set('7'));
    expect(signs()).toBe(20);
    expect(document.querySelector('.mp-root')!.ariaBusy).toBe('true');
    await act(async () => come());
    await settled();
    expect(signs()).toBe(2);
    expect(inside()).toBe('12 of 48 stashes');
    expect(mocked.getMapLevels).toHaveBeenCalledTimes(1);
  });

  it('can be left again when it cannot be loaded, by key and by wheel', async () => {
    mocked.getMapLevels.mockRejectedValue(new Error('Database is locked'));
    await open();
    // Nobody waited for it.
    expect(signs()).toBe(20);
    for (const back of [
      () => press('-'),
      () => wheel(100, {}, document.querySelector('.t-none')!),
    ]) {
      act(() => void press('+'));
      await screen.findByText('Database is locked');
      act(() => void back());
      expect(signs()).toBe(20);
    }
    act(() => void press('+'));
    mocked.getMapLevels.mockImplementation(async () => levelsOf(answer));
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await settled();
    expect([time(), signs()]).toEqual(['2 years', 20]);
  });

  it('leaves out what changed before it', async () => {
    await openAll();
    expect(foot()).toContain('Own o1');
    act(() => spanSetting.set('7'));
    expect(foot()).toBeUndefined();
    expect(hot()).toBe(1);
    // The bar still counts the store.
    expect(document.querySelector('.mp-count')!.textContent).toBe(`2 changed since ${day(SINCE)}`);
  });

  it('moves on with its own start, though the answer says the same', async () => {
    spanSetting.set('7');
    await openAll();
    expect(hot()).toBe(1);
    const old = answer;
    mocked.getMapLevels.mockImplementation(async () =>
      levelsOf((days) => {
        const it = old(days);
        return it.window
          ? { ...it, window: { ...it.window, from: '2026-12-19T00:00:00.000Z' } }
          : it;
      }),
    );
    await act(async () => refresh());
    await waitFor(() => expect(hot()).toBe(0));
  });

  it('says when nothing changed in it, with the way out', async () => {
    spanSetting.set('1');
    await openAll();
    expect(screen.getByText('No running stash changed in the last day')).toBeTruthy();
    expect(inside()).toBe('0 of 48 stashes');
    // Seven days are the first that show something.
    fireEvent.click(button('Show 7 days'));
    await settled();
    expect(signs()).toBe(2);
    act(() => spanSetting.set('1'));
    expect(document.querySelector<HTMLElement>('.mp-calm')!.hidden).toBe(false);
    wheel(100, {}, document.querySelector('.mp-calm')!);
    expect(spanSetting.get()).toBe('7');
  });

  it('keeps the focus on a sign that stays, and in the map when it goes', async () => {
    await openAll();
    act(() => screen.getByRole('link', { name: 'Photo archive in the cellar' }).focus());
    act(() => spanSetting.set('7'));
    const sign = screen.getByRole('link', { name: 'Photo archive in the cellar' });
    expect(document.activeElement).toBe(sign);
    within7 = { mains: [main(1)] };
    await act(async () => refresh());
    await waitFor(() => expect(document.activeElement).toBe(plane()));
    press('ArrowDown');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Caddy in the cellar' }));
  });

  it('marks as seen at every level', async () => {
    spanSetting.set('7');
    await openAll();
    // The server has not taken it yet; the other levels know already.
    let taken = () => {};
    mocked.setSeen.mockReturnValue(
      new Promise((done) => (taken = () => done({ previous: SINCE } as never))),
    );
    fireEvent.click(button('Seen'));
    await waitFor(() => expect(hot()).toBe(0));
    act(() => spanSetting.set('30'));
    await settled();
    expect([signs(), hot()]).toEqual([20, 0]);
    news = [];
    mocked.getMapLevels.mockClear();
    await act(async () => taken());
    await screen.findByText('Marked 2 as seen');
    expect(mocked.getMapLevels).toHaveBeenCalledTimes(1);
  });

  it('takes "seen" back in what came after it too', async () => {
    let come = () => {};
    mocked.getMapLevels.mockReturnValueOnce(
      new Promise((done) => (come = () => done(levelsOf(answer)))),
    );
    mocked.setSeen.mockResolvedValue({ previous: SINCE } as never);
    await open();
    news = [];
    fireEvent.click(button('Seen'));
    await screen.findByText('Marked 2 as seen');
    await act(async () => come());
    await settled();
    expect(hot()).toBe(0);
    fireEvent.click(button('Undo'));
    expect(hot()).toBe(1);
  });

  it('runs there and leaves nothing of the way behind', async () => {
    await openAll();
    still = false;
    wheel(-100);
    await rest(40);
    expect(document.querySelector<HTMLElement>('.mp-stage')!.style.transform).toContain('scale(');
    expect(plane().getAttribute('data-moving')).toBe('');
    act(() => spanSetting.set('7'));
    // The time runs, what is drawn is still the old picture.
    expect(time()).not.toBe('7 days');
    await waitFor(() => expect(signs()).toBe(2), { timeout: 3000 });
    expect([time(), inside()]).toEqual(['7 days', '12 of 48 stashes']);
    expect(plane().hasAttribute('data-moving')).toBe(false);
    expect(document.querySelectorAll('.mp-plane [style*="will-change"]')).toHaveLength(0);
  });
});

describe('the list of the phone', () => {
  it('has the same control, and its wheel only scrolls', async () => {
    size = { width: 375, height: 640 };
    within7 = { mains: [main(1), main(7, { leaves: [leaf('l2')] })] };
    await open();
    await waitFor(() => expect(document.querySelectorAll('.mp-item')).toHaveLength(21));
    expect(wheel(-100, {}, document.querySelector('.mp-list')!).defaultPrevented).toBe(false);
    expect(spanSetting.get()).toBe('all');
    act(() => spanSetting.set('7'));
    await settled();
    const names = [...document.querySelectorAll('.mp-item b')].map((it) => it.textContent);
    expect(names).toEqual(['Sign m1', 'Photo archive']);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Seen 1');
    fireEvent.click(button('Shorter time'));
    expect(spanSetting.get()).toBe('1');
    expect(screen.getByText('No running stash changed in the last day')).toBeTruthy();
    fireEvent.click(button('Show 7 days'));
    expect(spanSetting.get()).toBe('7');
  });

  it('has the newest first at the automatic time', async () => {
    size = { width: 375, height: 640 };
    news = [];
    const mains = [
      main(1, { size: 3, updated: '2026-03-01T08:00:00.000Z' }),
      main(2, { size: 1, updated: '2026-12-01T08:00:00.000Z' }),
      main(3, { size: 2, updated: '2024-12-01T08:00:00.000Z' }),
    ];
    mocked.getOverview.mockImplementation(async (params) => ({ ...answer(params?.days), mains }));
    mocked.getMapLevels.mockImplementation(async () =>
      levelsOf((time) => ({ ...answer(time), mains })),
    );
    const names = () => [...document.querySelectorAll('.mp-item b')].map((it) => it.textContent);
    spanSetting.set('auto');
    await open();
    await waitFor(() => expect(names()).toEqual(['Network', 'Caddy', 'Keycloak']));
    act(() => spanSetting.set('all'));
    await settled();
    expect(names()).toEqual(['Caddy', 'Keycloak', 'Network']);
  });

  it('does not say of the older ones that they were seen', async () => {
    size = { width: 375, height: 640 };
    spanSetting.set('auto');
    await open();
    expect((await screen.findByText(/^Unchanged/)).textContent).toBe('Unchanged 19');
    act(() => spanSetting.set('90'));
    await settled();
    expect(screen.getByText(/^Seen/, { selector: 'h2' }).textContent).toBe('Seen 19');
  });

  it('says that the map is being built, not that nothing changed', async () => {
    size = { width: 375, height: 640 };
    spanSetting.set('auto');
    news = [];
    mocked.getOverview.mockImplementation(async (params) => ({
      ...{ ...answer(params?.days), ...NONE, ready: false },
    }));
    await open();
    expect(await screen.findByText('Building the map…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull();
  });

  it('says no number of changes from before the time', async () => {
    size = { width: 375, height: 640 };
    // The answer names two of ten; those further back are none of this time.
    mocked.getOverview.mockImplementation(async (params) => ({
      ...answer(params?.days),
      changed_total: 10,
    }));
    mocked.getMapLevels.mockImplementation(async () => ({
      ...levelsOf(answer),
      changed_total: 10,
    }));
    news = [
      changed('m1', { at: '2026-12-18T10:00:00.000Z' }),
      changed('m7', { at: '2026-12-18T09:00:00.000Z' }),
    ];
    await open();
    await screen.findByText('+8 changed');
    act(() => spanSetting.set('7'));
    await settled();
    expect(document.querySelectorAll('.mp-item.hot')).toHaveLength(2);
    expect(screen.queryByText(/^\+\d+ changed/)).toBeNull();
  });
});

it('says at the automatic time that no stash is running, as at all time', async () => {
  spanSetting.set('auto');
  news = [];
  const ended = (): Overview => ({
    ...{ ...answer(AUTO), ...NONE, total: 5, ended: 5 },
    window: { days: 365, from: '2025-12-20T10:00:00.000Z', inside: 0, older: 0 },
  });
  mocked.getOverview.mockImplementation(async () => ended());
  mocked.getMapLevels.mockImplementation(async () => levelsOf(ended));
  await open();
  expect(await screen.findByText('No stash is running')).toBeTruthy();
  expect(screen.getByRole('link', { name: '5 ended' })).toBeTruthy();
});

it('has nothing to zoom in an empty store', async () => {
  mocked.getOverview.mockImplementation(async () =>
    overview({ ...NONE, changed: [], changed_total: 0, total: 0, ended: 0 }),
  );
  await open();
  expect(await screen.findByText('No stashes yet')).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Time on the map' })).toBeNull();
  act(() => void press('+'));
  expect(spanSetting.get()).toBe('all');
  expect(asked()).toEqual(['all']);
});
