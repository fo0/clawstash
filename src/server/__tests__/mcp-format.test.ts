import { describe, it, expect } from 'vitest';
import type { SearchStashItem, Stash, StashFile, StashListItem, StashMeta } from '../db-types';
import {
  LIST_DESCRIPTION_MAX,
  dropEmpty,
  errorResult,
  formatArchived,
  formatDeleted,
  formatFile,
  formatList,
  formatSearch,
  formatStash,
  formatWrite,
  jsonResult,
  shorten,
} from '../mcp-format';

const ID = '0a1b2c3d-1111-4111-8111-111111111111';
const AT = '2026-05-04T10:11:12.345Z';
const SHORT = new Map([[ID, '0a1b2c3d']]);

function file(overrides: Partial<StashFile> = {}): StashFile {
  return {
    id: 'f1',
    stash_id: ID,
    filename: 'a.md',
    content: '# a',
    language: 'markdown',
    sort_order: 0,
    attachment: false,
    encoding: 'utf8',
    updated_at: AT,
    ...overrides,
  };
}

const base = {
  id: ID,
  name: 'Caddy',
  description: 'Reverse proxy',
  tags: ['ops'],
  version: 3,
  archived: false,
  backup_enabled: true,
  created_at: '2026-01-02T00:00:00.000Z',
  updated_at: AT,
};

function stash(overrides: Partial<Stash> = {}): Stash {
  return { ...base, metadata: {}, files: [file()], ...overrides };
}

function item(overrides: Partial<StashListItem> = {}): StashListItem {
  const { filename, language, attachment, encoding, updated_at } = file();
  return {
    ...base,
    total_size: 3,
    files: [{ filename, language, size: 3, attachment, encoding, updated_at }],
    ...overrides,
  };
}

const named = (...names: string[]) => names.map((filename) => ({ ...item().files[0], filename }));

describe('envelope', () => {
  it('writes JSON without indentation and leaves the value alone', () => {
    const value = { version: null, list: [], nested: { off: false } };
    expect(jsonResult(value)).toEqual({
      content: [{ type: 'text', text: '{"version":null,"list":[],"nested":{"off":false}}' }],
    });
  });

  it('flags an error as one', () => {
    expect(errorResult('no')).toEqual({
      content: [{ type: 'text', text: 'Error: no' }],
      isError: true,
    });
  });
});

describe('dropEmpty', () => {
  it('drops empty values but keeps 0 and false', () => {
    expect(
      dropEmpty({ a: null, b: undefined, c: '', d: [], e: {}, zero: 0, no: false, x: ['y'] }),
    ).toEqual({ zero: 0, no: false, x: ['y'] });
  });
});

describe('shorten', () => {
  it('keeps a short text and puts it on one line', () => {
    expect(shorten('one\n two\t three ')).toBe('one two three');
    const exact = 'x'.repeat(LIST_DESCRIPTION_MAX);
    expect(shorten(exact)).toBe(exact);
  });

  it('cuts a long text between words, within the limit', () => {
    const text = 'word '.repeat(60);
    const short = shorten(text);
    expect(short.length).toBeLessThanOrEqual(LIST_DESCRIPTION_MAX);
    expect(short).toMatch(/word…$/);
    expect(shorten('aaaa bbbb cccc', 10)).toBe('aaaa bbbb…');
  });

  it('cuts inside a single long word without splitting a character', () => {
    expect(shorten('x'.repeat(200))).toBe(`${'x'.repeat(159)}…`);
    expect(shorten(`${'x'.repeat(158)}😀😀`)).toBe(`${'x'.repeat(158)}…`);
  });
});

describe('formatList', () => {
  it('says only what helps to choose', () => {
    expect(formatList({ stashes: [item()], total: 7 }, SHORT)).toEqual({
      total: 7,
      stashes: [
        {
          id: '0a1b2c3d',
          name: 'Caddy',
          description: 'Reverse proxy',
          tags: ['ops'],
          updated: '2026-05-04',
          files: ['a.md'],
        },
      ],
    });
  });

  it('leaves out what is empty and marks an archived stash', () => {
    const bare = item({ name: '', description: '', tags: [], archived: true });
    expect(formatList({ stashes: [bare], total: 1 }, SHORT).stashes).toEqual([
      { id: '0a1b2c3d', archived: true, updated: '2026-05-04', files: ['a.md'] },
    ]);
  });

  it('names five files and counts when there are more', () => {
    const [five, six] = formatList(
      {
        stashes: [
          item({ files: named('1', '2', '3', '4', '5') }),
          item({ files: named('1', '2', '3', '4', '5', '6') }),
        ],
        total: 2,
      },
      SHORT,
    ).stashes as Record<string, unknown>[];
    expect(five.files).toHaveLength(5);
    expect(five).not.toHaveProperty('file_count');
    expect(six).toMatchObject({ files: ['1', '2', '3', '4', '5'], file_count: 6 });
  });

  it('keeps an empty list visible', () => {
    expect(formatList({ stashes: [], total: 0 }, new Map())).toEqual({ total: 0, stashes: [] });
  });
});

describe('formatSearch', () => {
  const search = (hit: Partial<SearchStashItem>, match?: 'all' | 'any', filtered = false) =>
    formatSearch(
      { stashes: [{ ...item(), relevance: 4.2, ...hit }], total: 1, query: 'q', match },
      SHORT,
      filtered,
    );
  const first = (hit: Partial<SearchStashItem>) =>
    (search(hit).stashes as Record<string, unknown>[])[0];

  it('gives each place as file:line, heading and text', () => {
    const hit = first({
      snippets: { file_content: 'not needed' },
      places: [
        { file: 'a.md', line: 12, heading: 'Upgrade', text: 'Caddy 2.11' },
        { file: 'b.yml', line: 1, text: 'image: caddy' },
      ],
    });
    expect(hit.places).toEqual([
      { line: 'a.md:12', heading: 'Upgrade', text: 'Caddy 2.11' },
      { line: 'b.yml:1', text: 'image: caddy' },
    ]);
    expect(hit).not.toHaveProperty('snippet');
    expect(hit).not.toHaveProperty('relevance');
  });

  it('falls back to one snippet, content first', () => {
    expect(first({ snippets: { name: 'n', description: 'd', file_content: 'c' } }).snippet).toBe(
      'c',
    );
    expect(first({ snippets: { description: 'd' } }).snippet).toBe('d');
    // Name and tags are in the item already.
    expect(first({ snippets: { name: 'n', tags: 't' } })).not.toHaveProperty('snippet');
    expect(first({})).not.toHaveProperty('snippet');
  });

  it('says so when no stash holds every word', () => {
    expect(search({}, 'any').note).toMatch(/^No stash holds all words/);
    expect(search({}, 'any', true).note).toMatch(/^No stash with this filter holds all words/);
    expect(search({}, 'all')).not.toHaveProperty('note');
    expect(formatSearch({ stashes: [], total: 0, query: 'q', match: 'any' }, SHORT, false)).toEqual(
      {
        total: 0,
        stashes: [],
      },
    );
  });
});

describe('formatStash', () => {
  it('keeps metadata, dates, version and file facts, and drops defaults', () => {
    const { total_size, files } = item();
    const meta: StashMeta = { ...base, metadata: { kind: 'note' }, total_size, files };
    expect(formatStash(meta)).toEqual({
      id: ID,
      name: 'Caddy',
      description: 'Reverse proxy',
      tags: ['ops'],
      metadata: { kind: 'note' },
      version: 3,
      created_at: '2026-01-02T00:00:00.000Z',
      updated_at: AT,
      total_size: 3,
      files: [{ filename: 'a.md', language: 'markdown', size: 3, updated_at: AT }],
    });
  });

  it('gives a flag that is not at its default', () => {
    expect(formatStash(stash({ archived: true, backup_enabled: false }))).toMatchObject({
      archived: true,
      backup_enabled: false,
    });
  });

  it('returns metadata as stored, empty and false values included', () => {
    const metadata = { done: false, archived: false, owner: null, note: '', list: [], sub: {} };
    expect(formatStash(stash({ metadata })).metadata).toEqual(metadata);
  });

  it('does not shorten the description', () => {
    const description = 'line one\n'.repeat(80);
    expect(formatStash(stash({ description })).description).toBe(description);
  });

  it('adds the content of text files byte for byte, but no base64', () => {
    const content = ' \r\n\ttext  \n\n';
    const result = formatStash(
      stash({
        files: [
          file({ content }),
          file({ filename: 'empty.txt', content: '', language: '' }),
          file({ filename: 'x.png', content: 'AAEC', encoding: 'base64', attachment: true }),
        ],
      }),
    );
    expect(result.files).toEqual([
      { filename: 'a.md', language: 'markdown', size: 12, updated_at: AT, content },
      { filename: 'empty.txt', size: 0, updated_at: AT, content: '' },
      {
        filename: 'x.png',
        language: 'markdown',
        size: 3,
        attachment: true,
        encoding: 'base64',
        updated_at: AT,
      },
    ]);
    expect(result.total_size).toBe(15);
  });
});

describe('a stash without files', () => {
  it('still answers with a files list everywhere', () => {
    const none = { name: '', files: [] };
    expect(formatWrite(stash(none))).toEqual({ id: ID, version: 3, files: [] });
    expect(formatStash(stash(none))).toMatchObject({ total_size: 0, files: [] });
    expect(formatList({ stashes: [item(none)], total: 1 }, SHORT).stashes).toEqual([
      expect.objectContaining({ files: [] }),
    ]);
  });
});

describe('formatFile', () => {
  it('keeps content byte for byte, empty and base64 included', () => {
    expect(formatFile(file({ content: ' a\r\n' })).content).toBe(' a\r\n');
    expect(formatFile(file({ content: '' })).content).toBe('');
    expect(formatFile(file({ content: 'AAEC', encoding: 'base64', attachment: true }))).toEqual(
      expect.objectContaining({ content: 'AAEC', encoding: 'base64', attachment: true, size: 3 }),
    );
  });
});

describe('answers to a write', () => {
  it('gives the full ID, version and names, and echoes nothing else', () => {
    expect(formatWrite(stash({ metadata: { a: 1 } }))).toEqual({
      id: ID,
      version: 3,
      name: 'Caddy',
      files: ['a.md'],
    });
  });

  it('gives the archive flag either way', () => {
    expect(formatArchived(stash())).toEqual({ id: ID, name: 'Caddy', archived: false });
    expect(formatArchived(stash({ archived: true })).archived).toBe(true);
  });

  it('names the deleted stash', () => {
    expect(formatDeleted(stash())).toBe(`Stash "Caddy" (${ID}) deleted successfully.`);
    expect(formatDeleted(stash({ name: '' }))).toBe(`Stash (${ID}) deleted successfully.`);
  });
});
