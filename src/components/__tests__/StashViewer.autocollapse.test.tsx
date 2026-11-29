// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StashViewer from '../StashViewer';
import { AUTO_COLLAPSE_PREF_KEY } from '../../utils/auto-collapse';
import type { Stash, StashFile } from '../../types';

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function lines(n: number): string {
  return Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
}

function file(id: string, lineCount: number, extra: Partial<StashFile> = {}): StashFile {
  return {
    id,
    stash_id: 'abc',
    filename: `${id}.txt`,
    content: lines(lineCount),
    language: 'text',
    sort_order: 0,
    attachment: false,
    encoding: 'utf8',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

function stash(id: string, files: StashFile[]): Stash {
  return {
    id,
    name: `Stash ${id}`,
    description: '',
    tags: [],
    metadata: {},
    version: 1,
    archived: false,
    backup_enabled: true,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    files,
  };
}

function viewer(s: Stash) {
  return (
    <StashViewer
      stash={s}
      onEdit={vi.fn()}
      onDuplicate={vi.fn()}
      onDelete={vi.fn()}
      onArchive={vi.fn()}
      onBack={vi.fn()}
      onAnalyzeStash={vi.fn()}
      onFilterTag={vi.fn()}
      isFavorite={false}
      onToggleFavorite={vi.fn()}
    />
  );
}

const isCollapsed = (filename: string) =>
  screen.queryByRole('button', { name: `Expand ${filename}` }) !== null;

describe('StashViewer auto-collapse', () => {
  it('collapses files over 250 lines by default and leaves the rest open', () => {
    render(viewer(stash('abc', [file('long', 251), file('short', 250)])));
    expect(isCollapsed('long.txt')).toBe(true);
    expect(isCollapsed('short.txt')).toBe(false);
  });

  it('uses the stored threshold', () => {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '5');
    render(viewer(stash('abc', [file('six', 6), file('five', 5)])));
    expect(isCollapsed('six.txt')).toBe(true);
    expect(isCollapsed('five.txt')).toBe(false);
  });

  it('collapses nothing when the setting is 0 (off)', () => {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '0');
    render(viewer(stash('abc', [file('huge', 5000)])));
    expect(isCollapsed('huge.txt')).toBe(false);
  });

  it('leaves attachments open — they show their card', () => {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '1');
    render(viewer(stash('abc', [file('att', 50, { attachment: true })])));
    expect(isCollapsed('att.txt')).toBe(false);
    expect(screen.getByTestId('attachment-card')).toBeTruthy();
  });

  it('lets the user expand an auto-collapsed file and keeps that across a save', () => {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '5');
    const first = stash('abc', [file('long', 10)]);
    const view = render(viewer(first));
    fireEvent.click(screen.getByRole('button', { name: 'Expand long.txt' }));
    expect(isCollapsed('long.txt')).toBe(false);

    // Same stash, new files array (a save): the user's choice stands.
    view.rerender(viewer(stash('abc', [file('long', 12)])));
    expect(isCollapsed('long.txt')).toBe(false);
  });

  it('keeps the choices when an update re-issues every file id (restore, refresh)', () => {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '5');
    const view = render(
      viewer(
        stash('abc', [
          file('long', 10, { filename: 'long.txt' }),
          file('other', 10, { filename: 'other.txt' }),
        ]),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Expand long.txt' }));
    expect(isCollapsed('long.txt')).toBe(false);
    expect(isCollapsed('other.txt')).toBe(true);

    // The server re-inserts file rows under new ids on every update.
    view.rerender(
      viewer(
        stash('abc', [
          file('long-v2', 12, { filename: 'long.txt' }),
          file('other-v2', 12, { filename: 'other.txt' }),
          file('added-v2', 10, { filename: 'added.txt' }),
        ]),
      ),
    );
    expect(isCollapsed('long.txt')).toBe(false);
    expect(isCollapsed('other.txt')).toBe(true);
    // New by name: starts from the setting.
    expect(isCollapsed('added.txt')).toBe(true);
  });

  it('re-applies the setting when another stash opens', () => {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '5');
    const view = render(viewer(stash('abc', [file('long', 10)])));
    fireEvent.click(screen.getByRole('button', { name: 'Expand long.txt' }));

    view.rerender(viewer(stash('def', [file('other', 10)])));
    expect(isCollapsed('other.txt')).toBe(true);
  });

  it('expands an auto-collapsed file from the quick-jump bar', () => {
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '5');
    render(viewer(stash('abc', [file('a', 2), file('long', 10)])));
    expect(isCollapsed('long.txt')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'long.txt' }));
    expect(isCollapsed('long.txt')).toBe(false);
  });
});
