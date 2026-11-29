// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StashViewer from '../StashViewer';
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
  vi.restoreAllMocks();
});

// "Hello, PNG!" is 11 bytes; its base64 is 16 characters with one "=".
const PNG_BYTES = 'Hello, PNG!';
const PNG_B64 = btoa(PNG_BYTES);

function file(overrides: Partial<StashFile> & Pick<StashFile, 'id' | 'filename'>): StashFile {
  return {
    stash_id: 'abc',
    content: 'plain text',
    language: 'text',
    sort_order: 0,
    attachment: false,
    encoding: 'utf8',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const binary = file({
  id: 'b',
  filename: 'logo.png',
  content: PNG_B64,
  language: '',
  attachment: true,
  encoding: 'base64',
});
const textAttachment = file({
  id: 't',
  filename: 'README.md',
  content: '# Heading\n\nbody',
  language: 'markdown',
  attachment: true,
});
const regular = file({ id: 'r', filename: 'notes.txt', content: 'regular content' });

function renderViewer(files: StashFile[]) {
  const stash: Stash = {
    id: 'abc',
    name: 'Bundle',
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

/** Capture the Blob and anchor of a download (jsdom has neither object URLs nor navigation). */
function captureDownload() {
  const blobs: Blob[] = [];
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: (blob: Blob) => {
      blobs.push(blob);
      return 'blob:mock';
    },
    revokeObjectURL: vi.fn(),
  });
  const anchors: HTMLAnchorElement[] = [];
  const realCreate = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const el = realCreate(tag);
    if (tag === 'a') {
      (el as HTMLAnchorElement).click = vi.fn();
      anchors.push(el as HTMLAnchorElement);
    }
    return el;
  });
  return { anchors, blobs };
}

function fileBox(container: HTMLElement, index: number): HTMLElement {
  return container.querySelector(`#stash-file-${index}`) as HTMLElement;
}

describe('StashViewer attachments', () => {
  it('shows a file card instead of the base64 content', () => {
    const { container } = renderViewer([binary]);
    const box = fileBox(container, 0);

    const card = screen.getByTestId('attachment-card');
    expect(card.textContent).toContain('logo.png');
    expect(card.textContent).toContain('11 B');
    expect(card.textContent).toContain('PNG · binary');
    // Never rendered or highlighted.
    expect(box.textContent).not.toContain(PNG_B64);
    expect(box.querySelector('pre.file-content')).toBeNull();
  });

  it('offers no Preview, Wrap, Lines, Maximize or Copy for a binary attachment', () => {
    renderViewer([binary]);
    expect(screen.queryByRole('button', { name: /rendered preview|raw source/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Wrap long lines/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /line numbers/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Maximize logo.png' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Copy logo\.png/ })).toBeNull();
    // One Download (on the card) while expanded — the header does not repeat it.
    expect(screen.getAllByRole('button', { name: 'Download logo.png' })).toHaveLength(1);
  });

  it('keeps Copy for a text attachment and does not render its Markdown', () => {
    const { container } = renderViewer([textAttachment]);
    expect(screen.getByRole('button', { name: /^Copy README\.md/ })).toBeTruthy();
    expect(screen.getByTestId('attachment-card').textContent).toContain('MD · text');
    expect(container.querySelector('.markdown-body')).toBeNull();
    expect(screen.queryByRole('button', { name: /rendered preview|raw source/ })).toBeNull();
    expect(screen.queryByText('Table of Contents')).toBeNull();
  });

  it('downloads the decoded bytes, not the base64 text', async () => {
    renderViewer([binary]);
    const { anchors, blobs } = captureDownload();

    fireEvent.click(screen.getByRole('button', { name: 'Download logo.png' }));

    expect(anchors).toHaveLength(1);
    expect(anchors[0].download).toBe('logo.png');
    expect(await blobs[0].text()).toBe(PNG_BYTES);
  });

  it('moves Download to the header while the attachment is collapsed', () => {
    renderViewer([binary]);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse logo.png' }));
    expect(screen.queryByTestId('attachment-card')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Download logo.png' })).toHaveLength(1);
  });

  it('puts a placeholder for base64 files into the download-all bundle', async () => {
    renderViewer([regular, binary]);
    const { blobs } = captureDownload();

    fireEvent.click(screen.getByRole('button', { name: 'Download all 2 files as one text file' }));

    expect(await blobs[0].text()).toBe(
      '// === notes.txt ===\nregular content\n\n' +
        '// === logo.png ===\n[binary file, 11 bytes — not included]',
    );
  });

  it('still renders regular files as before next to an attachment', () => {
    const { container } = renderViewer([regular, binary]);
    expect(fileBox(container, 0).querySelector('pre.file-content')?.textContent).toContain(
      'regular content',
    );
    expect(screen.getByRole('button', { name: 'Maximize notes.txt' })).toBeTruthy();
  });

  it('counts decoded bytes in the Details size', () => {
    renderViewer([binary]);
    fireEvent.click(screen.getByRole('tab', { name: /Details|Metadata/ }));
    const sizeRow = screen.getByRole('rowheader', { name: 'Size' }).closest('tr');
    expect(sizeRow?.textContent).toContain('11 B');
  });
});
