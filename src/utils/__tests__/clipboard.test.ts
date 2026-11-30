// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { copyToClipboard } from '../clipboard';

afterEach(() => {
  delete (document as { execCommand?: unknown }).execCommand;
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('cleans up the temporary field and restores focus when legacy copy throws', async () => {
  const trigger = document.createElement('button');
  document.body.append(trigger);
  trigger.focus();
  const execCommand = vi.fn(() => {
    const field = document.activeElement as HTMLTextAreaElement;
    expect(field.value).toBe('  Example\ntext  ');
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
    throw new Error('Copy unavailable');
  });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });

  expect(await copyToClipboard('  Example\ntext  ')).toBe(false);
  expect(execCommand).toHaveBeenCalledWith('copy');
  expect(document.querySelector('textarea')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('does not start a delayed fallback after its preview is no longer current', async () => {
  let rejectWrite!: (reason: Error) => void;
  const writeText = vi.fn(
    () =>
      new Promise<void>((_, reject) => {
        rejectWrite = reject;
      }),
  );
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const execCommand = vi.fn(() => true);
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });

  let current = true;
  const promise = copyToClipboard('Example', { isCurrent: () => current });
  current = false;
  rejectWrite(new Error('Copy refused'));

  expect(await promise).toBe(false);
  expect(execCommand).not.toHaveBeenCalled();
  expect(document.querySelector('textarea')).toBeNull();
});

it.each(['another preview', 'the main app'])(
  'does not overwrite a successful copy from %s on late rejection of a preview copy',
  async (caller) => {
    let rejectOldWrite!: (reason: Error) => void;
    const oldWrite = new Promise<void>((_, reject) => {
      rejectOldWrite = reject;
    });
    let clipboard = '';
    const writeText = vi
      .fn(async (text: string) => {
        clipboard = text;
      })
      .mockReturnValueOnce(oldWrite);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const execCommand = vi.fn(() => {
      clipboard = document.querySelector('textarea')!.value;
      return true;
    });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });

    const stale = vi.fn();
    const old = copyToClipboard('Older preview text', {
      isCurrent: () => true,
      onCurrentResult: stale,
    });
    const newContext = caller === 'another preview' ? { isCurrent: () => true } : undefined;
    expect(await copyToClipboard('Newer text', newContext)).toBe(true);
    rejectOldWrite(new Error('Copy refused'));
    const oldCopied = await old;

    expect(clipboard).toBe('Newer text');
    expect(execCommand).not.toHaveBeenCalled();
    expect(oldCopied).toBe(false);
    expect(stale).not.toHaveBeenCalled();
  },
);

it('does not publish feedback for a superseded modern write that resolves late', async () => {
  let finishOldWrite!: () => void;
  const oldWrite = new Promise<void>((resolve) => {
    finishOldWrite = resolve;
  });
  const writeText = vi.fn().mockReturnValueOnce(oldWrite).mockResolvedValueOnce(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const stale = vi.fn();
  const latest = vi.fn();

  const old = copyToClipboard('Older text', { onCurrentResult: stale });
  expect(await copyToClipboard('Newer text', { onCurrentResult: latest })).toBe(true);
  finishOldWrite();

  // Its modern write succeeded; only the obsolete UI feedback is suppressed.
  expect(await old).toBe(true);
  expect(latest).toHaveBeenCalledExactlyOnceWith(true);
  expect(stale).not.toHaveBeenCalled();
});

it.each(['First\rSecond', 'First\r\nSecond'])(
  'refuses legacy copy rather than normalize %j',
  async (text) => {
    vi.stubGlobal('navigator', {});
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });

    expect(await copyToClipboard(text)).toBe(false);
    expect(execCommand).not.toHaveBeenCalled();
    expect(document.querySelector('textarea')).toBeNull();
  },
);
