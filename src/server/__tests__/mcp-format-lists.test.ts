import { describe, it, expect } from 'vitest';
import type { AnswerRow, ChangedStash, StashExtras } from '../../knowledge-types';
import type { SearchStashItem, StashListItem } from '../db-types';
import { formatChanges, formatList, formatSearch, type Extras } from '../mcp-format-lists';

const ID = '0a1b2c3d-1111-4111-8111-111111111111';
const AT = '2026-05-04T10:11:12.345Z';
const SHORT = new Map([[ID, '0a1b2c3d']]);

function item(overrides: Partial<StashListItem> = {}): StashListItem {
  return {
    ...{ id: ID, name: 'Caddy', description: 'Reverse proxy', tags: ['ops'], version: 3 },
    ...{ archived: false, backup_enabled: true, total_size: 3 },
    ...{ created_at: '2026-01-02T00:00:00.000Z', updated_at: AT },
    files: [
      {
        ...{ filename: 'a.md', language: 'markdown', size: 3 },
        ...{ attachment: false, encoding: 'utf8', updated_at: AT },
      },
    ],
    ...overrides,
  };
}

const named = (...names: string[]) => names.map((filename) => ({ ...item().files[0], filename }));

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
      { shortIds: SHORT, filtered },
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
    const none = { stashes: [], total: 0, query: 'q', match: 'any' as const };
    expect(formatSearch(none, { shortIds: SHORT, filtered: false })).toEqual({
      total: 0,
      stashes: [],
    });
  });

  it('gives the first hits whole and names the others', () => {
    const places = [1, 2, 3].map((line) => ({ file: 'a.md', line, text: `line ${line}` }));
    const stashes = Array.from({ length: 7 }, (_, i) => ({
      ...item({ id: `id-${i}`, archived: i === 6 }),
      relevance: 1,
      places,
    }));
    const hits = formatSearch(
      { stashes, total: 7, query: 'q' },
      { shortIds: new Map(), filtered: false },
    ).stashes as Record<string, unknown[]>[];
    expect(hits.map((hit) => hit.places?.length)).toEqual([2, 1, 1, 1, 1, undefined, undefined]);
    expect(hits[1]).toMatchObject({ description: 'Reverse proxy', updated: '2026-05-04' });
    // The places name the files already.
    expect(hits[1]).not.toHaveProperty('files');
    expect(hits[5]).toEqual({ id: 'id-5', name: 'Caddy' });
    expect(hits[6]).toEqual({ id: 'id-6', name: 'Caddy', archived: true });
  });

  it('names the files of a hit without places', () => {
    expect(first({}).files).toEqual(['a.md']);
  });

  it('puts table rows on top, each cell with its column', () => {
    const row: AnswerRow = {
      ...{
        id: ID,
        name: 'Round of May',
        sign: 'May',
        file: 'report.md',
        line: 11,
        section: 'Done',
      },
      ...{ head: ['Service', 'Host', '', 'Now'], cells: ['Caddy', '', 'old', '2.11.9'] },
      ...{ updated: AT, ended: true },
    };
    const answer = formatSearch(
      { stashes: [], total: 1, query: 'caddy' },
      { shortIds: SHORT, filtered: false, rows: [row] },
    );
    expect(answer.rows).toEqual([
      {
        row: 'Caddy · old · Now: 2.11.9',
        in: 'Round of May',
        id: '0a1b2c3d',
        line: 'report.md:11',
        ended: true,
        updated: '2026-05-04',
      },
    ]);
  });
});

describe('state and ended', () => {
  const known = (overrides: Partial<StashExtras>): Extras =>
    new Map([
      [
        ID,
        {
          ...{ sign: 'Caddy', state: 'Runs 2.11.9.', state_by: 'agent', changed_at: AT },
          ...{ reads: 3, ended: false, belongs: null },
          ...overrides,
        } as StashExtras,
      ],
    ]);
  const listed = (extras: Partial<StashExtras>, stash: Partial<StashListItem> = {}) =>
    (
      formatList({ stashes: [item(stash)], total: 1 }, SHORT, known(extras)).stashes as Record<
        string,
        unknown
      >[]
    )[0];

  it('gives the state an agent wrote instead of the description', () => {
    expect(listed({})).toMatchObject({ state: 'Runs 2.11.9.' });
    expect(listed({})).not.toHaveProperty('description');
  });

  it('does not pass off the first sentence of the page as a state', () => {
    expect(listed({ state_by: 'page' })).toMatchObject({ description: 'Reverse proxy' });
    expect(listed({ state_by: 'page' })).not.toHaveProperty('state');
  });

  it('marks an ended stash, but an archived one only once', () => {
    expect(listed({ ended: true }).ended).toBe(true);
    const archived = listed({ ended: true }, { archived: true });
    expect(archived.archived).toBe(true);
    expect(archived).not.toHaveProperty('ended');
  });

  it('says what changed instead of tags and files', () => {
    const change: ChangedStash = {
      ...{ id: ID, name: 'Caddy', sign: 'Caddy', kind: 'changed', at: AT, from: 1, to: 3 },
      ...{ values: [{ label: 'Upload', old: '10 MB', now: '64 MB' }], more: 2, state: '' },
      ...{ main: null, file: 'a.md', line: 7 },
    } as ChangedStash;
    const changes = (extras: Partial<StashExtras>) =>
      formatChanges(
        { stashes: [item()], total: 1, since: '2026-05-01' },
        SHORT,
        known({ state: '', state_by: '', ...extras }),
      );
    expect(changes({ change })).toEqual({
      since: '2026-05-01',
      total: 1,
      stashes: [
        {
          ...{ id: '0a1b2c3d', name: 'Caddy', changed: ['Upload 10 MB → 64 MB'], more: 2 },
          ...{ line: 'a.md:7', updated: '2026-05-04' },
        },
      ],
    });
    expect(changes({ change: { ...change, kind: 'new' } }).stashes).toEqual([
      {
        ...{ id: '0a1b2c3d', name: 'Caddy', description: 'Reverse proxy', new: true },
        updated: '2026-05-04',
      },
    ]);
  });
});
