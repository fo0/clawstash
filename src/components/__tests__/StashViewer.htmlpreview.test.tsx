// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import StashViewer from '../StashViewer';
import type { Stash } from '../../types';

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

function renderHtmlFile(content = '<h1>Hello</h1><p>World</p>') {
  const stash: Stash = {
    id: 'abc',
    name: 'Page',
    description: '',
    tags: [],
    metadata: {},
    version: 1,
    archived: false,
    backup_enabled: true,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    files: [
      {
        id: 'f0',
        stash_id: 'abc',
        filename: 'page.html',
        content,
        language: 'html',
        sort_order: 0,
        attachment: false,
        encoding: 'utf8',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  };
  const view = render(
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
  const iframe = view.container.querySelector('iframe.html-preview') as HTMLIFrameElement;
  return { ...view, iframe };
}

/** jsdom does no layout: pretend the framed document is `height` px tall. */
function stubDocumentHeight(iframe: HTMLIFrameElement, height: number) {
  const root = iframe.contentDocument!.documentElement;
  Object.defineProperty(root, 'scrollHeight', { configurable: true, value: height });
  Object.defineProperty(root, 'clientHeight', { configurable: true, value: 150 });
}

describe('StashViewer HTML preview', () => {
  it('sandboxes the frame with allow-same-origin only — scripts stay disabled', () => {
    const { iframe } = renderHtmlFile();
    expect(iframe.getAttribute('sandbox')).toBe('allow-same-origin');
  });

  it('renders a complete document with charset, viewport and readable type', () => {
    const { iframe } = renderHtmlFile();
    const doc = iframe.getAttribute('srcdoc') ?? '';
    expect(doc.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(doc).toContain('<meta charset="utf-8">');
    expect(doc).toContain('name="viewport" content="width=device-width, initial-scale=1"');
    expect(doc).toContain('font-size:16px');
    expect(doc).toContain('<h1>Hello</h1><p>World</p>');
  });

  it('sizes the frame to its document once it has loaded', () => {
    const { iframe } = renderHtmlFile();
    expect(iframe.style.height).toBe('');
    stubDocumentHeight(iframe, 1234);
    fireEvent.load(iframe);
    expect(iframe.style.height).toBe('1234px');
  });

  it('keeps a 200px floor for a tiny document', () => {
    const { iframe } = renderHtmlFile('<p>x</p>');
    const root = iframe.contentDocument!.documentElement;
    Object.defineProperty(root, 'scrollHeight', { configurable: true, value: 40 });
    Object.defineProperty(root, 'clientHeight', { configurable: true, value: 150 });
    root.getBoundingClientRect = () => ({ height: 40 }) as DOMRect;
    fireEvent.load(iframe);
    expect(iframe.style.height).toBe('200px');
  });

  it('drops the measured height while maximized and restores it after', () => {
    const { iframe, container } = renderHtmlFile();
    stubDocumentHeight(iframe, 900);
    fireEvent.load(iframe);
    expect(iframe.style.height).toBe('900px');

    fireEvent.click(screen.getByRole('button', { name: 'Maximize page.html' }));
    expect(container.querySelector('iframe.html-preview')).toBe(iframe);
    expect(iframe.style.height).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Restore page.html' }));
    expect(iframe.style.height).toBe('900px');
  });
});
