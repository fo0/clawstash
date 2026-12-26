// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askAhead, forgetAll, onLoadError, put, refresh, useLoad, without } from '../useLoad';

/** A call that is answered by hand. */
function calls() {
  const answers: { give: (value: string) => void; break: (error: Error) => void }[] = [];
  const fetcher = vi.fn(
    () => new Promise<string>((give, reject) => answers.push({ give, break: reject })),
  );
  return { fetcher, answers };
}
const load = (key: string | null, fetcher: () => Promise<string>) =>
  renderHook((props: { key: string | null }) => useLoad(props.key, fetcher), {
    initialProps: { key },
  });

beforeEach(() => forgetAll());
afterEach(() => {
  cleanup();
  onLoadError(null);
  vi.useRealTimers();
});

describe('useLoad', () => {
  it('loads once for two users and shows the answer again without waiting', async () => {
    const { fetcher, answers } = calls();
    const first = load('a', fetcher);
    const second = load('a', fetcher);
    expect(first.result.current).toMatchObject({ data: undefined, busy: true });
    await act(async () => answers[0]!.give('one'));
    expect([first.result.current.data, second.result.current.data]).toEqual(['one', 'one']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    cleanup();

    vi.useFakeTimers({ now: Date.now() + 10_000 });
    const again = load('a', fetcher);
    expect(again.result.current).toMatchObject({ data: 'one', busy: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('takes an answer asked for ahead, and asks itself when that one failed', async () => {
    const { fetcher, answers } = calls();
    const told = vi.fn();
    onLoadError(told);
    askAhead('a', fetcher);
    askAhead('b', fetcher);
    const first = load('a', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () => {
      answers[0]!.give('early');
      answers[1]!.break(new Error('gone'));
    });
    expect(first.result.current.data).toBe('early');
    expect(told).not.toHaveBeenCalled();
    const second = load('b', fetcher);
    expect(second.result.current).toMatchObject({ busy: true, error: undefined });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('never shows an answer that was asked for before the sign-out', async () => {
    const { fetcher, answers } = calls();
    load('a', fetcher);
    cleanup();
    forgetAll();
    const { result } = load('a', fetcher);
    await act(async () => answers[1]!.give('mine'));
    await act(async () => answers[0]!.give('of somebody else'));
    expect(result.current.data).toBe('mine');
  });

  it('never lets an older answer overwrite a newer one', async () => {
    const { fetcher, answers } = calls();
    const { result } = load('a', fetcher);
    act(() => result.current.reload());
    await act(async () => answers[1]!.give('new'));
    await act(async () => answers[0]!.give('old'));
    expect(result.current.data).toBe('new');

    act(() => result.current.reload());
    act(() => put('a', 'written'));
    await act(async () => answers[2]!.give('before the write'));
    expect(result.current).toMatchObject({ data: 'written', busy: false });
  });

  it('keeps the last answer when a refresh fails, and tells the shell', async () => {
    const told = vi.fn();
    onLoadError(told);
    const { fetcher, answers } = calls();
    const { result } = load('a', fetcher);
    await act(async () => answers[0]!.give('one'));
    act(() => refresh('a'));
    const error = new Error('offline');
    await act(async () => answers[1]!.break(error));
    expect(result.current).toMatchObject({ data: 'one', error, busy: false });
    expect(told).toHaveBeenCalledWith(error);
    act(() => result.current.reload());
    await act(async () => answers[2]!.give('two'));
    expect(result.current).toMatchObject({ data: 'two', error: undefined });
  });

  it('asks again when the window gets the focus back, not for a fresh answer', async () => {
    const { fetcher, answers } = calls();
    load('a', fetcher);
    await act(async () => answers[0]!.give('one'));
    window.dispatchEvent(new Event('focus'));
    expect(fetcher).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ now: Date.now() + 10_000 });
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('follows its key and loads nothing without one', async () => {
    const { fetcher, answers } = calls();
    const hook = load(null, fetcher);
    expect(hook.result.current).toMatchObject({ data: undefined, busy: false });
    hook.rerender({ key: 'a' });
    hook.rerender({ key: 'b' });
    await act(async () => answers[0]!.give('of a'));
    expect(hook.result.current.data).toBeUndefined();
    await act(async () => answers[1]!.give('of b'));
    expect(hook.result.current.data).toBe('of b');
  });

  it('asks for nothing that was deleted, but for the rest', async () => {
    const [gone, other] = [calls(), calls()];
    load('stash/a/related', gone.fetcher);
    load('tags', other.fetcher);
    await act(async () => gone.answers[0]!.give('old'));
    await act(async () => other.answers[0]!.give('old'));
    let left = () => {};
    act(() => void (left = without('stash/a')));
    expect(other.fetcher).toHaveBeenCalledTimes(2);
    // However old the answer is, and wherever it is wanted.
    vi.useFakeTimers({ now: Date.now() + 60_000 });
    act(() => void window.dispatchEvent(new Event('focus')));
    load('stash/a/related', gone.fetcher);
    expect(gone.fetcher).toHaveBeenCalledTimes(1);
    act(() => left());
    load('stash/a/related', gone.fetcher);
    expect(gone.fetcher).toHaveBeenCalledTimes(2);
  });

  it('forgets the oldest of more than 30, never what is on the screen', async () => {
    const { fetcher, answers } = calls();
    const { result } = load('shown', fetcher);
    await act(async () => answers[0]!.give('here'));
    act(() => {
      for (let n = 0; n < 40; n++) put(`other/${n}`, n);
    });
    expect(result.current.data).toBe('here');
    const never = () => new Promise<string>(() => {});
    expect(load('other/2', never).result.current.data).toBeUndefined();
    expect(load('other/39', never).result.current.data).toBe(39);
    await waitFor(() => expect(result.current.data).toBe('here'));
  });
});
