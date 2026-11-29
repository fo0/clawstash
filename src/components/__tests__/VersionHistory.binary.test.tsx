// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import VersionHistory from '../VersionHistory';
import type { StashVersion, StashVersionListItem } from '../../types';

// A base64 file in the version detail (#802): a size line instead of base64
// text, no Copy, and Download hands back the decoded bytes.

const getVersions = vi.fn();
const getVersion = vi.fn();
vi.mock('../../api', () => ({
  api: {
    getVersions: (...args: unknown[]) => getVersions(...args),
    getVersion: (...args: unknown[]) => getVersion(...args),
  },
}));

let clicked: HTMLAnchorElement[];
let blobs: Blob[];

beforeEach(() => {
  clicked = [];
  blobs = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this);
  });
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: (b: Blob) => {
      blobs.push(b);
      return 'blob:mock';
    },
    revokeObjectURL: () => {},
  });
});

afterEach(() => {
  cleanup();
  getVersions.mockReset();
  getVersion.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const LIST: StashVersionListItem[] = [
  {
    id: 'v3',
    stash_id: 'abc',
    name: 'Assets',
    description: '',
    version: 3,
    created_by: 'system',
    created_at: '2026-01-01T00:00:00.000Z',
    file_count: 2,
    total_size: 10,
  },
];

const VERSION_3 = {
  id: 'v3',
  stash_id: 'abc',
  name: 'Assets',
  description: '',
  tags: [],
  metadata: {},
  version: 3,
  created_by: 'system',
  created_at: '2026-01-01T00:00:00.000Z',
  files: [
    { filename: 'notes.md', content: '# Notes', language: 'markdown', sort_order: 0 },
    {
      filename: 'logo.png',
      content: 'iVBORwD/',
      language: '',
      sort_order: 1,
      attachment: true,
      encoding: 'base64',
    },
  ],
} as StashVersion;

async function openDetail() {
  getVersions.mockResolvedValue(LIST);
  getVersion.mockResolvedValue(VERSION_3);
  render(<VersionHistory stashId="abc" currentVersion={4} onRestore={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'View version 3' }));
  await waitFor(() => expect(screen.getByText('logo.png')).toBeTruthy());
}

describe('VersionHistory binary files', () => {
  it('shows a size line instead of base64 and offers no Copy for it', async () => {
    await openDetail();
    expect(screen.getByText('Binary file (6 B)')).toBeTruthy();
    expect(document.body.textContent).not.toContain('iVBORwD/');
    expect(screen.queryByRole('button', { name: 'Copy content of logo.png' })).toBeNull();
    // The text file keeps its Copy button.
    expect(screen.getByRole('button', { name: 'Copy content of notes.md' })).toBeTruthy();
  });

  it('downloads the decoded bytes under the versioned name', async () => {
    await openDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Download logo.png as of version 3' }));
    expect(clicked).toHaveLength(1);
    expect(clicked[0]!.download).toBe('logo.v3.png');
    expect(blobs).toHaveLength(1);
    const bytes = new Uint8Array(await blobs[0]!.arrayBuffer());
    expect(Array.from(bytes)).toEqual([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
  });
});
