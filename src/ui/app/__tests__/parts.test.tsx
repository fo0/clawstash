// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import { begin, useBegun, type Begun } from '../begin';
import { bootScript } from '../boot';
import { start } from '../nav';
import { PlusMenu } from '../PlusMenu';
import { startSetting } from '../theme';
import { fail, over, say } from '../toast';
import { Toasts } from '../Toasts';
import { tokenCare } from '../useCare';
import { useUnsaved } from '../useUnsaved';
import { go, to } from '../useRoute';

let stop = () => {};
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
  stop = start();
});
afterEach(() => {
  cleanup();
  stop();
  vi.useRealTimers();
});
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('notices', () => {
  it('stay 3 s, with Undo 8 s, errors until they are closed', () => {
    vi.useFakeTimers();
    render(<Toasts />);
    act(() => say('Saved v8'));
    pass(2900);
    expect(screen.getByRole('status').textContent).toBe('Saved v8');
    pass(200);
    expect(screen.getByRole('status').textContent).toBe('');

    const undo = vi.fn();
    act(() => say('Archived', { undo }));
    act(() => fail(new Error('Backup failed')));
    pass(7900);
    fireEvent.click(screen.getByText('Undo'));
    expect(undo).toHaveBeenCalledOnce();
    expect(screen.getByRole('status').textContent).toBe('');
    pass(60_000);
    expect(screen.getByRole('alert').textContent).toBe('Backup failed');
    fireEvent.click(screen.getByLabelText('Close'));
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('wait while the pointer is on them', () => {
    vi.useFakeTimers();
    render(<Toasts />);
    act(() => say('Archived'));
    const toast = screen.getByText('Archived').parentElement!;
    fireEvent.pointerEnter(toast);
    pass(20_000);
    expect(screen.queryByText('Archived')).toBeTruthy();
    fireEvent.pointerLeave(toast);
    pass(3100);
    expect(screen.queryByText('Archived')).toBeNull();
  });
});

describe('an error', () => {
  const answer = (status: number) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (!status) throw new TypeError('Failed to fetch');
        return Response.json({}, { status });
      }),
    );
  const failing = async (ask: () => Promise<unknown>, words?: string) => {
    answer(0);
    await ask().catch((error: unknown) => act(() => fail(words ?? error, error)));
    answer(200);
  };
  const shown = () => screen.getByRole('alert').textContent;
  const file = { filename: 'a.md', content: 'a' };
  afterEach(() => act(() => fail('')));

  it('goes when the same request works', async () => {
    render(<Toasts />);
    await failing(() => api.createStash({ files: [file] }), 'Not created');
    expect(shown()).toBe('Not created');
    await act(() => api.createStash({ files: [file], name: 'Notes' }));
    expect(shown()).toBe('');
  });

  it('stays when something else works', async () => {
    render(<Toasts />);
    await failing(() => api.archiveStash('1a', true), 'Not archived');
    await act(() => api.archiveStash('1b', true));
    await act(() => api.updateStash('1a', { tags: ['x'] }));
    act(() => say('Saved'));
    expect(shown()).toBe('Not archived');
    await act(() => api.archiveStash('1a', true));
    expect(shown()).toBe('');
  });

  it.each([
    ['archived', () => api.archiveStash('1a', true), () => api.archiveStash('1a', false)],
    [
      'tagged',
      () => api.updateStash('1a', { tags: ['old', 'x'] }),
      () => api.updateStash('1a', { tags: ['old', 'y'] }),
    ],
  ])('not %s stays when the same field got another value', async (word, ask, other) => {
    render(<Toasts />);
    await failing(ask, `Not ${word}`);
    await act(other);
    expect(shown()).toBe(`Not ${word}`);
    await act(ask);
    expect(shown()).toBe('');
  });

  it('goes when what is sent now has more tags and more text', async () => {
    render(<Toasts />);
    await failing(() => api.updateStash('1a', { tags: ['x'], files: [file] }), 'Not saved');
    const files = [{ ...file, content: 'a and more' }];
    await act(() => api.updateStash('1a', { tags: ['y', 'x'], files }));
    expect(shown()).toBe('');
  });

  it('of several stays until all of it works', async () => {
    render(<Toasts />);
    const errors: unknown[] = [];
    answer(0);
    for (const id of ['1a', '1b']) await api.deleteStash(id).catch((it) => errors.push(it));
    answer(200);
    act(() => fail('2 of 5 not deleted', errors));
    await act(() => api.deleteStash('1b'));
    expect(shown()).toBe('2 of 5 not deleted');
    await act(() => api.deleteStash('1a'));
    expect(shown()).toBe('');
  });

  it('that is none of a request goes by its name', () => {
    render(<Toasts />);
    act(() => fail('Not copied', 'copy'));
    act(() => over('connect'));
    expect(shown()).toBe('Not copied');
    act(() => over('copy'));
    expect(shown()).toBe('');
  });

  it('of a part goes with the whole, that of the whole not with a part', () => {
    render(<Toasts />);
    act(() => fail('Not backed up', 'backup/1a'));
    act(() => over('backup/1b'));
    expect(shown()).toBe('Not backed up');
    act(() => over('backup'));
    expect(shown()).toBe('');
    act(() => fail('Backup failed', 'backup'));
    act(() => over('backup/1a'));
    expect(shown()).toBe('Backup failed');
  });
});

describe('the + menu', () => {
  const clipboard = (readText: () => Promise<string>) =>
    Object.defineProperty(navigator, 'clipboard', { value: { readText }, configurable: true });
  const choose = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'New stash' }));
    await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name })));
  };
  const Editor = ({ took }: { took: (begun: Begun) => void }) => {
    useBegun(took);
    return null;
  };

  it('starts empty, with files or with the clipboard', async () => {
    const took = vi.fn();
    render(
      <>
        <PlusMenu />
        <Editor took={took} />
      </>,
    );
    await choose('New stash');
    expect(location.pathname + location.search).toBe('/new');
    expect(took).not.toHaveBeenCalled();

    const file = new File(['a'], 'notes.md');
    fireEvent.change(screen.getByLabelText('From files'), { target: { files: [file] } });
    expect(location.search).toBe('?as=file');
    expect(took).toHaveBeenLastCalledWith({ files: [file] });

    clipboard(() => Promise.resolve('# caddy'));
    await choose('From clipboard');
    expect(location.search).toBe('?as=clipboard');
    expect(took).toHaveBeenLastCalledWith({ text: '# caddy' });
    // Again from where we are: no new address, but the editor gets it.
    act(() => begin({ text: 'more' }));
    expect(took).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['empty', () => Promise.resolve('  ')],
    ['blocked', () => Promise.reject(new Error('NotAllowedError'))],
  ])('says so when the clipboard is %s', async (_, readText) => {
    clipboard(readText);
    render(
      <>
        <PlusMenu />
        <Toasts />
      </>,
    );
    await choose('From clipboard');
    expect(screen.getByRole('status').textContent).toBe('Clipboard is empty or blocked');
    expect(location.pathname).toBe('/');
  });
});

describe('unsaved text', () => {
  it('is kept on the way out, with a way back', () => {
    const keep = vi.fn();
    let saved = () => {};
    const Edit = ({ dirty }: { dirty: boolean }) => {
      saved = useUnsaved(dirty, keep);
      return null;
    };
    render(<Toasts />);
    act(() => go(to.edit('1a')));
    const edit = render(<Edit dirty />);
    act(() => go(to.start()));
    act(() => edit.unmount());
    expect(keep).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText('Undo'));
    expect(location.pathname).toBe('/stash/1a/edit');

    const again = render(<Edit dirty />);
    act(() => saved());
    act(() => again.unmount());
    expect(keep).toHaveBeenCalledOnce();
  });
});

it('offers nothing to take back over the login', () => {
  vi.useFakeTimers();
  render(<Toasts locked />);
  act(() => say('Draft kept', { undo: vi.fn() }));
  expect(screen.getByRole('status').textContent).toBe('Draft kept');
  pass(3100);
  expect(screen.getByRole('status').textContent).toBe('');
});

describe('before the first paint', () => {
  const boot = (light: boolean) => {
    document.documentElement.className = '';
    vi.stubGlobal('matchMedia', () => ({ matches: light }));
    // The script is a string for `layout.tsx`; there is no other way to run it.
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function(bootScript)();
    const { className, style } = document.documentElement;
    return [className, style.colorScheme, style.background];
  };
  const DARK = 'rgb(24, 23, 21)';
  const LIGHT = 'rgb(233, 231, 226)';

  it.each([
    [null, true, ['t-sys', 'light', LIGHT]],
    [null, false, ['t-sys', 'dark', DARK]],
    ['light', false, ['t-light', 'light', LIGHT]],
    ['dark', true, ['', 'dark', DARK]],
  ])('theme %s, system light: %s', (theme, light, want) => {
    if (theme) localStorage.setItem('clawstash_theme', theme);
    expect(boot(light)).toEqual(want);
  });
});

describe('settings of the browser', () => {
  it('take what is known and fall back to the first', () => {
    expect(startSetting.get()).toBe('map');
    startSetting.set('table');
    expect(localStorage.getItem('clawstash_start')).toBe('table');
    localStorage.setItem('clawstash_start', 'cards');
    expect(startSetting.get()).toBe('map');
  });
});

describe('a token that ends', () => {
  const now = new Date(2026, 11, 26, 10).getTime();
  const token = (label: string, day: number, hour = 9) =>
    ({ label, expiresAt: new Date(2026, 11, day, hour).toISOString() }) as never;
  it('is named when it is soon, the first one only', () => {
    expect(tokenCare([token('b', 31), token('a', 28)], now)?.text).toBe('Token ends in 2 days');
    expect(tokenCare([token('a', 27)], now)?.text).toBe('Token ends in 1 day');
    expect(tokenCare([token('a', 26, 23)], now)?.text).toBe('Token ends today');
    expect(tokenCare([token('a', 31)], now)?.tip).toBe('Token a ends on 31 Dec');
  });
  it('is not named when it is over, far away or without an end', () => {
    expect(tokenCare([token('a', 26, 8), token('b', 41)], now)).toBeNull();
    expect(tokenCare([{ expiresAt: null } as never], now)).toBeNull();
  });
});
