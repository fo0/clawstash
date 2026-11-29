// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import VersionDiff from '../VersionDiff';
import { buildUnifiedDiff, computeFileDiffs } from '../version-diff-utils';
import type { FileEncoding, StashVersion } from '../../types';

// Binary (base64) files in a comparison (#802): never a line diff of base64
// text — one line with the sizes on screen, and git's
// "Binary files a/x and b/x differ" in the copied unified diff.

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type F = { content: string; encoding?: FileEncoding };

function version(n: number, files: Record<string, F>): StashVersion {
  return {
    id: `v-${n}`,
    stash_id: 'abc',
    name: 'Stash',
    description: '',
    tags: [],
    metadata: {},
    version: n,
    created_by: 'admin',
    created_at: '2026-01-01T00:00:00.000Z',
    // `encoding` / `attachment` are sent by the server but not (yet) part of
    // `StashVersionFile` — the cast mirrors what arrives over the wire.
    files: Object.entries(files).map(([filename, f], i) => ({
      filename,
      content: f.content,
      language: '',
      sort_order: i,
      ...(f.encoding ? { encoding: f.encoding, attachment: f.encoding === 'base64' } : {}),
    })),
  };
}

const PNG_6 = { content: 'iVBORwD/', encoding: 'base64' as const }; // 6 bytes
const PNG_3 = { content: 'AAAA', encoding: 'base64' as const }; // 3 bytes

describe('computeFileDiffs with binary files', () => {
  it('reports sizes instead of lines for a changed, added and removed binary file', () => {
    const diffs = computeFileDiffs(
      version(1, { 'a.png': PNG_6, 'gone.bin': PNG_3 }),
      version(2, { 'a.png': PNG_3, 'new.bin': PNG_6 }),
    );
    const byName = new Map(diffs.map((d) => [d.filename, d]));
    expect(byName.get('a.png')).toEqual({
      filename: 'a.png',
      status: 'modified',
      hunks: [],
      binary: { oldSize: 6, newSize: 3 },
    });
    expect(byName.get('new.bin')?.status).toBe('added');
    expect(byName.get('new.bin')?.binary).toEqual({ oldSize: null, newSize: 6 });
    expect(byName.get('gone.bin')?.status).toBe('removed');
  });

  it('treats an identical binary file as unchanged and a text→binary switch as modified', () => {
    const diffs = computeFileDiffs(
      version(1, { 'same.png': PNG_6, 'x.dat': { content: 'text' } }),
      version(2, { 'same.png': PNG_6, 'x.dat': PNG_3 }),
    );
    const byName = new Map(diffs.map((d) => [d.filename, d]));
    expect(byName.get('same.png')?.status).toBe('unchanged');
    expect(byName.get('x.dat')?.status).toBe('modified');
    expect(byName.get('x.dat')?.binary).toEqual({ oldSize: 4, newSize: 3 });
  });

  it('writes git-style binary lines into the unified diff', () => {
    const diffs = computeFileDiffs(
      version(1, { 'a.png': PNG_6, 'gone.bin': PNG_3 }),
      version(2, { 'a.png': PNG_3, 'new.bin': PNG_6 }),
    );
    const patch = buildUnifiedDiff(diffs);
    expect(patch).toContain('Binary files a/a.png and b/a.png differ\n');
    expect(patch).toContain('Binary files /dev/null and b/new.bin differ\n');
    expect(patch).toContain('Binary files a/gone.bin and /dev/null differ\n');
    // No hunk header or base64 text for a binary file.
    expect(patch).not.toContain('@@');
    expect(patch).not.toContain('iVBORwD/');
  });
});

describe('VersionDiff binary rendering', () => {
  it('shows the sizes instead of a diff table', () => {
    render(
      <VersionDiff
        v1={version(1, { 'a.png': PNG_6, 'gone.bin': PNG_3 })}
        v2={version(2, { 'a.png': PNG_3, 'new.bin': PNG_6 })}
      />,
    );
    expect(screen.getByText('Binary file changed (old 6 B → new 3 B)')).toBeTruthy();
    expect(screen.getByText('Binary file (6 B)')).toBeTruthy();
    expect(screen.getByText('Binary file (3 B)')).toBeTruthy();
    expect(document.querySelector('.diff-table')).toBeNull();
    expect(document.body.textContent).not.toContain('iVBORwD/');
  });

  it('copies a binary change as a git-style line next to text hunks', async () => {
    render(
      <VersionDiff
        v1={version(1, { 'a.png': PNG_6, 'b.txt': { content: 'one' } })}
        v2={version(2, { 'a.png': PNG_3, 'b.txt': { content: 'two' } })}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Copy diff of this comparison in unified format' }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain('Binary files a/a.png and b/a.png differ');
    expect(copied).toContain('--- a/b.txt');
    expect(copied).toContain('+two');
  });
});
