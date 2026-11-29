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
  const promise = copyToClipboard('Example', () => current);
  current = false;
  rejectWrite(new Error('Copy refused'));

  expect(await promise).toBe(false);
  expect(execCommand).not.toHaveBeenCalled();
  expect(document.querySelector('textarea')).toBeNull();
});
