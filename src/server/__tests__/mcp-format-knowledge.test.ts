import { describe, it, expect } from 'vitest';
import type { ChangedStash, MapSign, Overview, StashContext, Tie } from '../../knowledge-types';
import {
  changeFields,
  contextFields,
  echoFields,
  formatOverview,
  overviewIds,
  rowFields,
} from '../mcp-format-knowledge';

const NONE = new Map<string, string>();

const changed = (id: string, overrides: Partial<ChangedStash> = {}): ChangedStash => ({
  ...{ id, name: `Name ${id}`, sign: id, kind: 'changed', at: '2026-05-04T00:00:00.000Z' },
  ...{ from: 1, to: 2, values: [], more: 0, state: '', main: null },
  ...overrides,
});
const main = (id: string, overrides: Partial<MapSign> = {}): MapSign => ({
  ...{ id, name: `Name ${id}`, sign: id, cell: 0, size: 1, state: '', state_by: '' },
  ...{ updated: '2026-05-04T00:00:00.000Z', leaves: [], more: 0, ended: 0 },
  ...overrides,
});
const leaf = (sign: string) => ({ id: sign, sign, name: `Name ${sign}`, why: 'named here' });
const overview = (overrides: Partial<Overview> = {}): Overview => ({
  ...{ ready: true, as_of: '2026-05-05T00:00:00.000Z', since: '2026-05-01T00:00:00.000Z' },
  ...{ total: 40, ended: 0, changed: [], changed_total: 0, mains: [], lines: [], tags: [] },
  ...{ window: null, loose: { items: [], more: 0 } },
  ...overrides,
});
const tie = (id: string, overrides: Partial<Tie> = {}): Tie => ({
  ...{ id, name: `Name ${id}`, sign: id, why: 'named here', weight: 0.5, by: 'text' },
  ...{ ended: false, state: '', updated: '2026-05-04T00:00:00.000Z', changed: false },
  ...overrides,
});

describe('formatOverview', () => {
  it('names what hangs on a main stash and counts what is not named', () => {
    const mains = [
      main('hub', { leaves: [leaf('a'), leaf('b')], more: 3, state: 'Runs.', state_by: 'agent' }),
      main('page', { state: 'x '.repeat(100), state_by: 'page' }),
    ];
    const items = Array.from({ length: 22 }, (_, i) => leaf(`s${i}`));
    const answer = formatOverview(overview({ mains, loose: { items, more: 5 } }), NONE);
    const [hub, page] = answer.main as Record<string, any>[];
    expect(hub).toEqual({ id: 'hub', name: 'Name hub', state: 'Runs.', with: ['a', 'b', '+3'] });
    expect(page).not.toHaveProperty('state');
    expect(page.about.length).toBeLessThanOrEqual(120);
    expect(answer.alone).toHaveLength(21);
    expect((answer.alone as string[]).at(-1)).toBe('+7');
  });

  it('gives eight changes and counts all', () => {
    const items = Array.from({ length: 9 }, (_, i) => changed(`c${i}`));
    const many = overview({ changed: items, changed_total: 30, mains: [main('hub')] });
    expect(formatOverview(many, NONE)).toMatchObject({ changed_total: 30 });
    expect(formatOverview(many, NONE).changed).toHaveLength(8);
    expect(overviewIds(many)).toEqual([...items.slice(0, 8).map(({ id }) => id), 'hub']);
    const few = overview({ changed: items.slice(0, 2), changed_total: 2 });
    expect(formatOverview(few, NONE)).not.toHaveProperty('changed_total');
  });

  it('shortens names like the state beside them', () => {
    const long = 'word '.repeat(98).trim();
    const mains = [main('hub', { name: long, leaves: [leaf(long)] })];
    const answer = formatOverview(
      overview({
        mains,
        changed: [changed('c', { sign: long })],
        loose: { items: [leaf(long)], more: 0 },
      }),
      NONE,
    ) as Record<string, any>;
    for (const name of [
      answer.main[0].name,
      answer.main[0].with[0],
      answer.changed[0].name,
      answer.alone[0],
    ]) {
      expect(name).toMatch(/^word .*…$/);
      expect(name.length).toBeLessThanOrEqual(80);
    }
  });

  it('says plainly when the index is being built, but not of an empty store', () => {
    expect(formatOverview(overview({ ready: false }), NONE).note).toMatch(/still being built/);
    expect(formatOverview(overview({ ready: false, total: 0 }), NONE)).toEqual({
      total: 0,
      since: '2026-05-01',
    });
  });
});

describe('changeFields', () => {
  it('gives values, their rest and the place, or that the stash is new', () => {
    expect(
      changeFields(
        changed('a', {
          values: [
            { label: 'Upload', old: '10 MB', now: '64 MB' },
            { label: '', old: '1', now: '2' },
          ],
          ...{ more: 4, file: 'a.md', line: 3 },
        }),
      ),
    ).toEqual({ changed: ['Upload 10 MB → 64 MB', '1 → 2'], more: 4, line: 'a.md:3' });
    expect(changeFields(changed('a'))).toEqual({});
    expect(changeFields(changed('a', { kind: 'new', file: 'a.md', line: 1 }))).toEqual({
      new: true,
    });
  });

  it('names an attachment without a line, and files that are gone', () => {
    expect(changeFields(changed('a', { file: 'a.bin' }))).toEqual({ file: 'a.bin' });
    expect(changeFields(changed('a', { removed: ['b.md'] }))).toEqual({ removed: ['b.md'] });
    const removed = ['a', 'b', 'c', 'd', 'e'];
    expect(changeFields(changed('a', { removed }))).toEqual({ removed: ['a', 'b', 'c', '+2'] });
  });
});

describe('contextFields', () => {
  const context = (overrides: Partial<StashContext>): StashContext => ({
    ...{ ready: true, related: [], total: 0, belongs: null, changed: null },
    ...overrides,
  });

  it('names each other stash once, five besides links and the main stash', () => {
    const related = ['linked', 'home', 'a', 'b', 'c', 'd', 'e', 'f'].map((id) => tie(id));
    const fields = contextFields(
      context({ related, belongs: { id: 'home', sign: 'Home', why: 'names this one' } }),
      [{ to: 'linked', as: 'see', name: 'Linked' }],
      NONE,
    );
    expect(fields.links).toEqual([{ to: 'linked', as: 'see', name: 'Linked' }]);
    expect(fields.belongs).toEqual({ id: 'home', name: 'Home', why: 'names this one' });
    expect((fields.related as { id: string }[]).map(({ id }) => id)).toEqual([...'abcde']);
  });

  it('does not repeat a main stash that is a link', () => {
    const belongs = { id: 'hub', sign: 'Hub', why: 'part of' };
    const links = [{ to: 'hub', as: 'part_of' as const, name: 'Hub' }];
    expect(contextFields(context({ belongs }), links, NONE)).toEqual({ links });
    expect(contextFields(context({}), [], NONE)).toEqual({});
  });

  it('says when something may be missing', () => {
    const { note } = contextFields(context({ ready: false }), [], NONE);
    expect(note).toMatch(/still being built/);
  });
});

describe('echoFields', () => {
  it('words check as a hint, and only when there is one', () => {
    const check = [{ id: 'p', name: 'Page', says: 'Caddy 2.11.7', file: 'a.md', line: 5 }];
    const fields = echoFields({ related: ['a', 'b'].map((id) => tie(id)), check }, NONE, 1);
    expect(fields.related).toEqual([{ id: 'a', name: 'Name a', why: 'named here' }]);
    expect(fields.check).toEqual([{ id: 'p', name: 'Page', says: 'Caddy 2.11.7', line: 'a.md:5' }]);
    expect(fields.check_hint).toMatch(/hint, sometimes wrong/);
    expect(echoFields({ related: [], check: [] }, NONE)).toEqual({});
  });
});

describe('rowFields', () => {
  it('shortens a long row', () => {
    const cells = ['Caddy', 'word '.repeat(60), 'word '.repeat(60)];
    const row = rowFields(
      {
        ...{ id: 'r', name: 'Report', sign: 'Report', file: 'a.md', line: 2, section: '' },
        ...{ head: ['Service', 'Note', 'More'], cells, updated: '2026-05-04T00:00:00Z' },
        ended: false,
      },
      NONE,
    );
    expect((row.row as string).length).toBeLessThanOrEqual(300);
    expect(row).not.toHaveProperty('ended');
  });
});
