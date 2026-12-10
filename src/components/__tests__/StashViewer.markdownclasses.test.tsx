// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import StashViewer from '../StashViewer';
import type { Stash, StashFile } from '../../types';

// The file-Markdown renderer lives inside StashViewer, so the class allowlist
// (`utils/markdown-classes.ts`, security sweep #819) is checked here against
// what that renderer really emits: heading anchors, Prism-highlighted fences,
// the copy-button scaffold and the Mermaid placeholder.

// Inline Mermaid hydration lazy-loads mermaid, which jsdom cannot render.
// The placeholder it would fill is what this file asserts on.
vi.mock('../../utils/mermaid-hydrate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/mermaid-hydrate')>()),
  hydrateMermaidPlaceholders: vi.fn(),
}));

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

const NOTES = [
  '# Guide',
  '',
  '- [x] done',
  '- [ ] open',
  '',
  '```ts',
  'const answer: number = 42; // why',
  '```',
  '',
  '```mermaid',
  'graph TD; A-->B;',
  '```',
  '',
  '<div class="modal-overlay"><div class="login-card">Session expired — sign in</div></div>',
  '',
  '<button class="code-copy-btn btn-danger">Delete</button>',
].join('\n');

function markdownFile(content: string): StashFile {
  return {
    id: 'f0',
    stash_id: 'abc',
    filename: 'notes.md',
    content,
    language: 'markdown',
    sort_order: 0,
    attachment: false,
    encoding: 'utf8',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

function renderBody(content: string): HTMLElement {
  const stash: Stash = {
    id: 'abc',
    name: 'My stash',
    description: '',
    tags: [],
    metadata: {},
    version: 1,
    archived: false,
    backup_enabled: true,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    files: [markdownFile(content)],
  };
  const { container } = render(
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
  return container.querySelector<HTMLElement>('.markdown-body')!;
}

describe('StashViewer — class allowlist on rendered file Markdown', () => {
  it('keeps what the renderer emits', () => {
    const body = renderBody(NOTES);

    expect(body.querySelector('h1 > a.heading-anchor')).toBeTruthy();
    expect(body.querySelectorAll('li > input[type="checkbox"]')).toHaveLength(2);
    expect(body.querySelector('div.mermaid-placeholder[data-mermaid-source]')).toBeTruthy();

    const block = body.querySelector('div.code-block')!;
    expect(block.querySelector(':scope > button.code-copy-btn > span.code-copy-icon')).toBeTruthy();
    const code = block.querySelector('pre > code.language-ts')!;
    expect(code.textContent).toBe('const answer: number = 42; // why\n');
    expect(code.querySelector('span.token.keyword')?.textContent).toBe('const');
    expect(code.querySelector('span.token.number')?.textContent).toBe('42');
    expect(code.querySelector('span.token.comment')?.textContent).toBe('// why');
  });

  it('strips app classes written as raw HTML', () => {
    const body = renderBody(NOTES);

    expect(body.querySelector('.modal-overlay, .login-card, .btn-danger')).toBeNull();
    expect(body.textContent).toContain('Session expired — sign in');
    // The spoofed copy button sits outside a code block: no class left at all.
    const spoof = [...body.querySelectorAll('button')].find((b) => b.textContent === 'Delete')!;
    expect(spoof.hasAttribute('class')).toBe(false);
  });
});
