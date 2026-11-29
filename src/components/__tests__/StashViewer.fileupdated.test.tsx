// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import StashViewer from '../StashViewer';
import { formatDateTime } from '../../utils/format';
import type { Stash, StashFile } from '../../types';

const NOW = new Date('2026-11-29T12:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function file(n: number, updatedAt: string): StashFile {
  return {
    id: `f${n}`,
    stash_id: 'abc',
    filename: `file-${n}.txt`,
    content: `content ${n}`,
    language: 'text',
    sort_order: n,
    attachment: false,
    encoding: 'utf8',
    updated_at: updatedAt,
  };
}

function renderViewer(files: StashFile[]) {
  const stash: Stash = {
    id: 'abc',
    name: 'Dates',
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
  return render(
    <StashViewer
      stash={stash}
      onEdit={vi.fn()}
      onDuplicate={vi.fn()}
      onDelete={vi.fn()}
      onArchive={vi.fn()}
      onBack={vi.fn()}
      onAnalyzeStash={vi.fn()}
      onFilterTag={vi.fn()}
      isFavorite={false}
      onToggleFavorite={vi.fn()}
    />,
  );
}

describe('StashViewer per-file updated date', () => {
  it('shows the relative time after the filename, the exact date in the tooltip', () => {
    const iso = '2026-11-26T12:00:00.000Z';
    const { container } = renderViewer([file(0, iso)]);
    const date = container.querySelector('#stash-file-0 .file-title .file-updated');
    expect(date?.textContent).toBe('· updated 3d ago');
    expect(date?.getAttribute('title')).toBe(`File updated ${formatDateTime(iso)}`);
    // Sits right after the name inside the title group.
    expect(date?.previousElementSibling?.classList.contains('file-name')).toBe(true);
  });

  it('reads "yesterday" in lower case mid-sentence', () => {
    const { container } = renderViewer([file(0, '2026-11-28T10:00:00.000Z')]);
    expect(container.querySelector('.file-updated')?.textContent).toBe('· updated yesterday');
  });

  it.each(['', 'not a date'])('renders nothing for %j', (value) => {
    const { container } = renderViewer([file(0, value)]);
    expect(container.querySelector('.file-updated')).toBeNull();
    expect(container.querySelector('.file-name')?.textContent).toBe('file-0.txt');
  });
});
