// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { copyToClipboard } from '../../utils/clipboard';
import { useClipboard } from '../useClipboard';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('does not publish a late app success after a newer preview click was refused', async () => {
  vi.useFakeTimers();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('navigator', { clipboard: { writeText: () => gate } });
  const { result } = renderHook(() => useClipboard());
  const old = result.current.copy('App title');
  const preview = vi.fn();
  try {
    const next = copyToClipboard('Preview text', { onCurrentResult: preview });
    await vi.runAllTimersAsync();
    expect(await next).toBe(false);
    expect(preview).toHaveBeenCalledExactlyOnceWith(false);
  } finally {
    await act(async () => {
      release();
      await old;
    });
  }
  expect(result.current.status).toBe('idle');
});
