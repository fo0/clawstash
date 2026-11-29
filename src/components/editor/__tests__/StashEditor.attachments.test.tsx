// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import StashEditor from '../StashEditor';
import type { CreateStashInput, Stash, StashFile } from '../../../types';

// Attachments (#802): the per-file attachment flag and the base64 encoding
// must survive load → edit → save, a binary pick must become a base64 card
// instead of a code editor full of base64, and a text pick stays editable.

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return Promise.resolve(new Response(JSON.stringify({ id: 'new' }), { status: 201 }));
    }
    return Promise.resolve(new Response(init?.method === 'PATCH' ? '{}' : '[]', { status: 200 }));
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function file(overrides: Partial<StashFile>): StashFile {
  return {
    id: 'f',
    stash_id: 'abc',
    filename: 'a.txt',
    content: 'a',
    language: '',
    sort_order: 0,
    attachment: false,
    encoding: 'utf8',
    updated_at: '2026-01-02T00:00:00.000Z',
    ...overrides,
  };
}

const STASH: Stash = {
  id: 'abc',
  name: 'Assets',
  description: '',
  tags: [],
  metadata: {},
  version: 2,
  archived: false,
  backup_enabled: true,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-02T00:00:00.000Z',
  files: [
    file({ id: 'f1', filename: 'notes.md', content: '# Notes', language: 'markdown' }),
    // 6 bytes of a PNG header as base64.
    file({
      id: 'f2',
      filename: 'logo.png',
      content: 'iVBORwD/',
      sort_order: 1,
      attachment: true,
      encoding: 'base64',
    }),
  ],
};

/** The JSON body of the save request (`PATCH` for an edit, `POST` for a create). */
function savedBody(method: 'PATCH' | 'POST'): CreateStashInput {
  const call = fetchMock.mock.calls.find(([, init]) => (init as RequestInit)?.method === method);
  if (!call) throw new Error(`no ${method} request`);
  return JSON.parse((call[1] as RequestInit).body as string) as CreateStashInput;
}

function pressSave() {
  fireEvent.keyDown(window, { key: 's', ctrlKey: true });
}

/** The row (`.editor-file`) whose filename input holds `name`. */
function row(container: HTMLElement, name: string): HTMLElement {
  const input = Array.from(
    container.querySelectorAll<HTMLInputElement>('.editor-file .file-name-input'),
  ).find((el) => el.value === name);
  if (!input) throw new Error(`no row ${name}`);
  return input.closest<HTMLElement>('.editor-file')!;
}

function pick(input: HTMLInputElement, files: File[]) {
  fireEvent.change(input, { target: { files } });
}

describe('StashEditor attachments', () => {
  it('round-trips the attachment toggle and base64 rows into the update payload', async () => {
    const onSave = vi.fn();
    const { container } = render(<StashEditor stash={STASH} onSave={onSave} onCancel={vi.fn()} />);

    // Base64 row: locked on, no language field, no code editor — a card instead.
    const binary = row(container, 'logo.png');
    const lock = within(binary).getByRole('checkbox', { name: 'File 2 attachment' });
    expect((lock as HTMLInputElement).checked).toBe(true);
    expect((lock as HTMLInputElement).disabled).toBe(true);
    expect(binary.querySelector('.file-lang-input')).toBeNull();
    expect(binary.querySelector('textarea')).toBeNull();
    expect(within(binary).getByText('6 B')).toBeTruthy();
    expect(within(binary).getByRole('button', { name: 'Replace file logo.png' })).toBeTruthy();
    expect(within(binary).getByRole('button', { name: 'Download logo.png' })).toBeTruthy();

    // Text row: toggle it on.
    const text = row(container, 'notes.md');
    fireEvent.click(within(text).getByRole('checkbox', { name: 'File 1 attachment' }));
    expect(screen.getByText('Unsaved changes')).toBeTruthy();

    pressSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('abc'));
    expect(savedBody('PATCH').files).toEqual([
      {
        filename: 'notes.md',
        content: '# Notes',
        language: 'markdown',
        attachment: true,
        encoding: 'utf8',
      },
      { filename: 'logo.png', content: 'iVBORwD/', attachment: true, encoding: 'base64' },
    ]);
  });

  it('keeps a language the API stored on a base64 file, so an untouched file stays unchanged', async () => {
    const onSave = vi.fn();
    const withLanguage: Stash = {
      ...STASH,
      files: [STASH.files[0], { ...STASH.files[1], language: 'png' }],
    };
    render(<StashEditor stash={withLanguage} onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Assets 2' } });

    pressSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('abc'));
    expect(savedBody('PATCH').files[1]).toEqual({
      filename: 'logo.png',
      content: 'iVBORwD/',
      language: 'png',
      attachment: true,
      encoding: 'base64',
    });
  });

  it('keeps the flags when a stash is duplicated', async () => {
    const onSave = vi.fn();
    render(
      <StashEditor
        stash={null}
        template={{ ...STASH, name: 'Assets (copy)' }}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );

    pressSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('new'));
    expect(savedBody('POST').files.map((f) => [f.filename, f.attachment, f.encoding])).toEqual([
      ['notes.md', false, 'utf8'],
      ['logo.png', true, 'base64'],
    ]);
  });

  it('attaches a binary file as a base64 card, not a code editor', async () => {
    const onSave = vi.fn();
    const { container } = render(<StashEditor stash={null} onSave={onSave} onCancel={vi.fn()} />);
    const attach = screen.getByRole('button', { name: /Attach File/ });
    expect(attach).toBeTruthy();
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    // [0] Import Files, [1] Attach File, [2] Replace file.
    pick(inputs[1]!, [
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])], 'logo.png'),
    ]);

    await waitFor(() => expect(row(container, 'logo.png')).toBeTruthy());
    const binary = row(container, 'logo.png');
    expect(binary.querySelector('.editor-attachment-card')).not.toBeNull();
    expect(binary.querySelector('textarea')).toBeNull();
    // The untouched blank starting row was replaced by the attachment.
    expect(container.querySelectorAll('.editor-file')).toHaveLength(1);

    pressSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('new'));
    expect(savedBody('POST').files).toEqual([
      { filename: 'logo.png', content: 'iVBORwD/', attachment: true, encoding: 'base64' },
    ]);
  });

  it('attaches a text file as an editable utf8 attachment', async () => {
    const onSave = vi.fn();
    const { container } = render(<StashEditor stash={null} onSave={onSave} onCancel={vi.fn()} />);
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    pick(inputs[1]!, [new File(['plain text'], 'readme.txt')]);

    await waitFor(() => expect(row(container, 'readme.txt')).toBeTruthy());
    const text = row(container, 'readme.txt');
    expect(text.querySelector('.editor-attachment-card')).toBeNull();
    expect((text.querySelector('textarea') as HTMLTextAreaElement).value).toBe('plain text');
    const toggle = within(text).getByRole('checkbox', { name: 'File 1 attachment' });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    expect((toggle as HTMLInputElement).disabled).toBe(false);

    pressSave();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(savedBody('POST').files[0]).toMatchObject({ attachment: true, encoding: 'utf8' });
  });

  it('imports a binary file through base64 instead of refusing it', async () => {
    const { container } = render(<StashEditor stash={null} onSave={vi.fn()} onCancel={vi.fn()} />);
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    pick(inputs[0]!, [
      new File([new Uint8Array([0, 1, 2])], 'blob.bin'),
      new File(['x = 1'], 'a.py'),
    ]);

    await waitFor(() => expect(container.querySelectorAll('.editor-file')).toHaveLength(2));
    expect(row(container, 'blob.bin').querySelector('.editor-attachment-card')).not.toBeNull();
    // A plain import keeps text files as ordinary (rendered) files.
    const py = row(container, 'a.py');
    expect(
      (within(py).getByRole('checkbox', { name: 'File 2 attachment' }) as HTMLInputElement).checked,
    ).toBe(false);
    expect(container.querySelector('.editor-import-skipped')).toBeNull();
  });

  it('replaces a binary file in place, keeping its name', async () => {
    const onSave = vi.fn();
    const { container } = render(<StashEditor stash={STASH} onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Replace file logo.png' }));
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]');
    pick(inputs[2]!, [new File([new Uint8Array([0, 0, 0])], 'other.png')]);

    await waitFor(() => expect(within(row(container, 'logo.png')).getByText('3 B')).toBeTruthy());
    pressSave();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(savedBody('PATCH').files[1]).toEqual({
      filename: 'logo.png',
      content: 'AAAA',
      attachment: true,
      encoding: 'base64',
    });
  });
  it('unticks Binary to turn a base64 HTML file back into a rendered text file (#805)', async () => {
    const onSave = vi.fn();
    // "<p>Grüße</p>" in Windows-1252: not valid UTF-8, so it was stored as base64.
    const legacy = btoa('<p>Gr\xfc\xdfe</p>');
    const stash: Stash = {
      ...STASH,
      files: [
        STASH.files[0],
        file({
          id: 'f2',
          filename: 'page.html',
          content: legacy,
          sort_order: 1,
          attachment: true,
          encoding: 'base64',
        }),
      ],
    };
    const { container } = render(<StashEditor stash={stash} onSave={onSave} onCancel={vi.fn()} />);
    const html = row(container, 'page.html');
    const binary = within(html).getByRole('checkbox', {
      name: 'File 2 binary',
    }) as HTMLInputElement;
    expect(binary.checked).toBe(true);
    fireEvent.click(binary);

    const after = row(container, 'page.html');
    expect(after.querySelector('.editor-attachment-card')).toBeNull();
    expect((after.querySelector('textarea') as HTMLTextAreaElement).value).toBe('<p>Grüße</p>');
    const attachment = within(after).getByRole('checkbox', {
      name: 'File 2 attachment',
    }) as HTMLInputElement;
    expect(attachment.checked).toBe(false);
    expect(attachment.disabled).toBe(false);

    pressSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('abc'));
    expect(savedBody('PATCH').files[1]).toEqual({
      filename: 'page.html',
      content: '<p>Grüße</p>',
      attachment: false,
      encoding: 'utf8',
    });
  });

  it('keeps a base64 file binary when its bytes are not text', () => {
    const { container } = render(<StashEditor stash={STASH} onSave={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(
      within(row(container, 'logo.png')).getByRole('checkbox', { name: 'File 2 binary' }),
    );

    expect(screen.getByText('1 file warning')).toBeTruthy();
    expect(screen.getByText('logo.png — does not look like text, kept as binary.')).toBeTruthy();
    const still = row(container, 'logo.png');
    expect(still.querySelector('.editor-attachment-card')).not.toBeNull();
    expect(
      (within(still).getByRole('checkbox', { name: 'File 2 binary' }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('ticks Binary to store a text file as base64 UTF-8 bytes', async () => {
    const onSave = vi.fn();
    const { container } = render(<StashEditor stash={STASH} onSave={onSave} onCancel={vi.fn()} />);
    const text = row(container, 'notes.md');
    const binary = within(text).getByRole('checkbox', {
      name: 'File 1 binary',
    }) as HTMLInputElement;
    expect(binary.checked).toBe(false);
    fireEvent.click(binary);

    const after = row(container, 'notes.md');
    expect(after.querySelector('.editor-attachment-card')).not.toBeNull();
    const attachment = within(after).getByRole('checkbox', {
      name: 'File 1 attachment',
    }) as HTMLInputElement;
    expect(attachment.checked).toBe(true);
    expect(attachment.disabled).toBe(true);

    pressSave();
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('abc'));
    expect(savedBody('PATCH').files[0]).toEqual({
      filename: 'notes.md',
      content: btoa('# Notes'),
      language: 'markdown',
      attachment: true,
      encoding: 'base64',
    });
  });
});
