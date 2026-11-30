// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { copyToClipboard } from '../clipboard';

afterEach(() => {
  delete (document as { execCommand?: unknown }).execCommand;
  vi.restoreAllMocks();
  vi.useRealTimers();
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

it('allows a browser refusal delivered in the next task of the original gesture to fall back', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', {
    clipboard: { writeText: () => new Promise<void>((_, reject) => setTimeout(reject, 5)) },
    userActivation: { isActive: true },
  });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  let clipboard = '';
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: () => {
      clipboard = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    },
  });
  const result = copyToClipboard('same gesture');
  await vi.advanceTimersByTimeAsync(5);
  expect(await result).toBe(true);
  expect(clipboard).toBe('same gesture');
});

it('does not borrow new activation for a late fallback after an independent keyboard copy', async () => {
  let reject!: (err: Error) => void;
  const pending = new Promise<void>((_, fail) => {
    reject = fail;
  });
  vi.stubGlobal('navigator', {
    clipboard: { writeText: () => pending },
    userActivation: { isActive: true },
  });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  let clipboard = 'initial';
  const execCommand = vi.fn(() => {
    clipboard = 'old text';
    return true;
  });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
  const old = copyToClipboard('old text');
  await new Promise((done) => setTimeout(done, 0));
  document.dispatchEvent(new Event('copy', { bubbles: true }));
  clipboard = 'independent keyboard copy';
  reject(new Error('Late refusal'));
  expect(await old).toBe(false);
  expect(clipboard).toBe('independent keyboard copy');
  expect(execCommand).not.toHaveBeenCalled();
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
    vi.stubGlobal('navigator', { clipboard: { writeText }, userActivation: { isActive: true } });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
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
    const newer = copyToClipboard('Newer text', newContext);
    rejectOldWrite(new Error('Copy refused'));
    expect(await newer).toBe(true);
    const oldCopied = await old;

    expect(clipboard).toBe('Newer text');
    expect(execCommand).not.toHaveBeenCalled();
    expect(oldCopied).toBe(false);
    expect(stale).not.toHaveBeenCalled();
  },
);

it('leaves the newer text on the clipboard after two overlapping successful copies', async () => {
  let clipboard = 'initial';
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writeText = vi.fn(async (text: string) => {
    if (text === 'A') await gate;
    clipboard = text;
  });
  vi.stubGlobal('navigator', { clipboard: { writeText }, userActivation: { isActive: true } });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const stale = vi.fn();
  const latest = vi.fn();
  const older = copyToClipboard('A', { onCurrentResult: stale });
  const newer = copyToClipboard('B', { onCurrentResult: latest });
  release();
  expect(await Promise.all([older, newer])).toEqual([true, true]);
  expect(clipboard).toBe('B');
  expect(writeText.mock.calls).toEqual([['A'], ['B']]);
  expect(stale).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledExactlyOnceWith(true);
});

it.each([false, true])(
  'waits briefly for the writer without replaying across another gesture (interrupted: %s)',
  async (interrupted) => {
    vi.useFakeTimers();
    let release!: () => void;
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const writes: string[] = [];
    const writeText = async (text: string) => {
      if (text === 'A') await gate;
      writes.push(text);
    };
    vi.stubGlobal('navigator', { clipboard: { writeText }, userActivation: { isActive: true } });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const old = copyToClipboard('A');
    const newer = copyToClipboard('B');
    try {
      await vi.advanceTimersByTimeAsync(30);
      if (interrupted) document.dispatchEvent(new Event('copy', { bubbles: true }));
    } finally {
      release();
      await old;
    }
    expect(await newer).toBe(!interrupted);
    expect(writes).toEqual(interrupted ? ['A'] : ['A', 'B']);
  },
);

it('expires a waiting gesture even when the browser has not run its timeout yet', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  const writeText = vi.fn(async (text: string) => {
    if (text === 'A') await gate;
  });
  vi.stubGlobal('navigator', { clipboard: { writeText }, userActivation: { isActive: true } });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const old = copyToClipboard('A');
  const next = copyToClipboard('B');
  clock.mockReturnValue(10_000);
  release();
  expect(await old).toBe(true);
  expect(await next).toBe(false);
  expect(writeText.mock.calls.flat()).toEqual(['A']);
});

it('refuses a blocked click without retrying it after the old native write finishes', async () => {
  vi.useFakeTimers();
  let release!: () => void;
  let clipboard = '';
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writeText = vi.fn(async (text: string) => {
    if (text === 'A') await gate;
    clipboard = text;
  });
  vi.stubGlobal('navigator', { clipboard: { writeText }, userActivation: { isActive: true } });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const stale = vi.fn();
  const latest = vi.fn();
  const old = copyToClipboard('A', { onCurrentResult: stale });
  try {
    const skipped = copyToClipboard('B', { onCurrentResult: latest });
    await vi.runAllTimersAsync();
    expect(await skipped).toBe(false);
    expect(latest).toHaveBeenCalledExactlyOnceWith(false);
    expect(writeText.mock.calls).toEqual([['A']]);
  } finally {
    release();
    await old;
  }
  expect(stale).not.toHaveBeenCalled();
  expect(clipboard).toBe('A');
  expect(await copyToClipboard('retry')).toBe(true);
  clipboard = 'independent copy';
  await vi.runAllTimersAsync();
  expect(clipboard).toBe('independent copy');
  expect(writeText.mock.calls).toEqual([['A'], ['retry']]);
});

it.each(['activation', 'focus', 'preview', 'superseded'])(
  'does not start a waiting copy after loss of %s',
  async (loss) => {
    let resolve!: () => void;
    const gate = new Promise<void>((done) => {
      resolve = done;
    });
    const writeText = vi.fn(async (text: string) => {
      if (text === 'A') await gate;
    });
    const activation = { isActive: true };
    vi.stubGlobal('navigator', { clipboard: { writeText }, userActivation: activation });
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    let current = true;
    const old = copyToClipboard('A');
    const feedback = vi.fn();
    const waiting = copyToClipboard('B', { isCurrent: () => current, onCurrentResult: feedback });
    activation.isActive = loss !== 'activation';
    focus.mockReturnValue(loss !== 'focus');
    current = loss !== 'preview';
    const newest = loss === 'superseded' ? copyToClipboard('C') : null;
    resolve();
    expect(await old).toBe(true);
    expect(await waiting).toBe(false);
    if (newest) expect(await newest).toBe(true);
    expect(writeText.mock.calls.flat()).toEqual(newest ? ['A', 'C'] : ['A']);
    expect(feedback.mock.calls).toEqual(current && !newest ? [[false]] : []);
  },
);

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
