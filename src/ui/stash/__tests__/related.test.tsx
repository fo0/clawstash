// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import type { StashContext, Tie } from '../../../knowledge-types';
import type { Stash } from '../../../types';
import { to } from '../../app/route';
import { forgetAll } from '../../app/useLoad';
import { Band } from '../Band';
import { BelongsTab } from '../BelongsTab';
import { useRelated } from '../useRelated';

vi.mock('../../../api', async (original) => {
  const real = await original<typeof import('../../../api')>();
  return { ...real, api: { ...real.api, getRelated: vi.fn() } };
});
vi.mock('../../app/store', () => ({ useApp: () => ({ width: 'full' }) }));
vi.mock('../../shared/useSize', () => ({ useSize: () => [() => {}, { width: 1400, height: 62 }] }));

const asked = vi.mocked(api.getRelated);
const tie = (id: string, more: Partial<Tie> = {}): Tie => ({
  id,
  name: `The ${id}`,
  sign: id,
  why: 'both on caddy',
  weight: 0.5,
  by: 'text',
  ended: false,
  state: '',
  updated: '2026-12-01T00:00:00.000Z',
  changed: false,
  ...more,
});
const around = (ready: boolean, ...related: Tie[]): StashContext => ({
  ready,
  related,
  total: related.length,
  belongs: null,
  changed: null,
});

beforeEach(() => {
  vi.useFakeTimers();
  forgetAll();
  asked.mockReset().mockResolvedValue(around(false));
});
afterEach(() => {
  cleanup();
  look(true);
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** The reader comes back to the tab of the browser, or leaves it. */
function look(shown: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: !shown });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

describe('while the server still builds what belongs together', () => {
  it('asks again after 2, 4 and then every 8 seconds, until it is there', async () => {
    const { result } = renderHook(() => useRelated('s1'));
    await pass(0);
    expect(asked).toHaveBeenCalledTimes(1);
    for (const [wait, times] of [
      [2000, 2],
      [4000, 3],
      [8000, 4],
      [8000, 5],
    ]) {
      await pass(wait! - 1);
      expect(asked).toHaveBeenCalledTimes(times! - 1);
      await pass(1);
      expect(asked).toHaveBeenCalledTimes(times!);
    }
    asked.mockResolvedValue(around(true, tie('keycloak')));
    await pass(8000);
    expect(result.current.data?.related).toHaveLength(1);
    expect(result.current.waited).toBe(true);
    await pass(600_000);
    expect(asked).toHaveBeenCalledTimes(6);
  });

  it('gives up on one that never gets ready, and starts anew for another stash', async () => {
    const { rerender } = renderHook(({ id }) => useRelated(id), { initialProps: { id: 's1' } });
    await pass(600_000);
    const { length } = asked.mock.calls;
    expect(length).toBeGreaterThan(5);
    expect(length).toBeLessThan(15);
    await pass(3_600_000);
    expect(asked).toHaveBeenCalledTimes(length);
    rerender({ id: 's2' });
    await pass(2000);
    expect(asked.mock.calls.slice(length)).toEqual([['s2'], ['s2']]);
  });

  it('goes on after a failure', async () => {
    renderHook(() => useRelated('s1'));
    await pass(0);
    asked.mockRejectedValueOnce(new Error('down'));
    await pass(2000);
    await pass(4000);
    expect(asked).toHaveBeenCalledTimes(3);
  });

  it('asks nothing in a hidden tab, nor when the stash is closed', async () => {
    const { unmount } = renderHook(() => useRelated('s1'));
    await pass(1000);
    look(false);
    await pass(60_000);
    expect(asked).toHaveBeenCalledTimes(1);
    look(true);
    await pass(2000);
    expect(asked).toHaveBeenCalledTimes(2);
    unmount();
    await pass(60_000);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('asks once for one that is ready', async () => {
    asked.mockResolvedValue(around(true));
    const { result } = renderHook(() => useRelated('s1'));
    await pass(600_000);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(result.current.waited).toBe(false);
  });
});

describe('what the reader sees meanwhile', () => {
  const NOTE = 'Still being built';
  const band = (context: StashContext | null) => {
    cleanup();
    return render(<Band context={context} onMore={() => {}} />).container;
  };

  it('is a word in the band, beside what is known already', () => {
    expect(band(around(false)).textContent).toContain(NOTE);
    const el = band(around(false, tie('keycloak')));
    expect(el.querySelectorAll('a')).toHaveLength(1);
    expect(el.textContent).toContain(NOTE);
    expect(band(around(true, tie('keycloak'))).textContent).not.toContain(NOTE);
    // Then nothing came of it: the band says so and keeps its place.
    expect(band(around(true)).textContent).toContain('Nothing yet');
    expect(band(null).querySelector('nav')).toBeTruthy();
  });

  it('is the same word in the tab, not that there is nothing', async () => {
    const route = to.stash('s1', { tab: 'belongs' });
    const stash = { id: 's1', name: 's', files: [], links: [] } as unknown as Stash;
    const tab = (context: StashContext) => (
      <BelongsTab stash={stash} context={context} route={route} wish={0} />
    );
    const { rerender } = render(tab(around(false)));
    await pass(0);
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(screen.queryByText(/^Nothing belongs/)).toBeNull();
    rerender(tab(around(false, tie('keycloak'))));
    expect(screen.getAllByRole('link', { name: /keycloak/ })).toHaveLength(1);
    expect(screen.getByText(NOTE)).toBeTruthy();
    rerender(tab(around(true)));
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(screen.getByText(/^Nothing belongs/)).toBeTruthy();
  });
});
