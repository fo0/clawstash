import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiHttpError } from '../../../api';
import { fits, queryOf, wordOf } from '../queries';
import { each } from '../many';
import { comparer, join, loadRows, withChanges, type Rows } from '../rows';
import { findTags } from '../TagItems';
import { answer, row, rowsUpTo } from './rows';

vi.mock('../../../api', async (original) => ({
  ...(await original<typeof import('../../../api')>()),
  api: { findStashes: vi.fn() },
}));
const find = vi.mocked(api.findStashes);
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);

beforeEach(() => find.mockReset());

describe('filter', () => {
  it('leaves archived ones out of all and of a tag only', () => {
    expect(queryOf({ only: '', tag: '' })).toEqual({ archived: false });
    expect(queryOf({ only: '', tag: 'infra' })).toEqual({ archived: false, tag: 'infra' });
    expect(queryOf({ only: 'changed', tag: '' })).toEqual({ changed: true });
    expect(queryOf({ only: 'archived', tag: '' })).toEqual({ archived: true });
  });

  it('says what is shown', () => {
    expect(wordOf({ only: '', tag: '' })).toBe('');
    expect(wordOf({ only: 'fav', tag: '' })).toBe('Favorites');
    expect(wordOf({ only: 'ended', tag: 'infra' })).toBe('Ended · infra');
  });

  it('knows which rows stay after archiving', () => {
    expect(fits({ only: '', tag: '' }, { archived: true })).toBe(false);
    expect(fits({ only: 'archived', tag: '' }, { archived: false })).toBe(false);
    expect(fits({ only: 'fav', tag: '' }, { archived: true })).toBe(true);
  });
});

describe('rows', () => {
  const old: Rows = { rows: [row(3), row(2)], total: 4, next: 'x', since: '' };

  it('shows a row that comes again only once, as it is now', () => {
    const again = row(3, { state: 'newer' });
    const all = join(old, { stashes: [row(1), again], total: 3, next: null });
    expect(ids(all.rows)).toEqual(['id-2', 'id-1', 'id-3']);
    expect(all.rows[2]!.state).toBe('newer');
    expect(all).toMatchObject({ total: 3, next: null });
  });

  it('counts down with the rows taken out', () => {
    const next = withChanges(old, (it) => (it.id === 'id-3' ? null : { ...it, archived: true }));
    expect(ids(next.rows)).toEqual(['id-2']);
    expect(next.rows[0]!.archived).toBe(true);
    expect(next.total).toBe(3);
  });

  it('loads page behind page until there are enough', async () => {
    const stashes = rowsUpTo(650);
    find.mockImplementation(async (query = {}) => answer(stashes, query));
    const some = await loadRows({ archived: false }, { sort: 'name', dir: 'asc' }, 300);
    expect(some.rows).toHaveLength(400);
    expect(find.mock.calls[0]![0]).toMatchObject({ sort: 'sign', dir: 'asc', since: 'seen' });
    expect(find.mock.calls[1]![0]).not.toHaveProperty('sort');
    const all = await loadRows({}, { sort: 'changed', dir: 'desc' }, Infinity);
    expect(new Set(ids(all.rows)).size).toBe(650);
    expect(all.next).toBeNull();
  });

  it('asks for more favorites than one request takes, and sorts them', async () => {
    const stashes = rowsUpTo(250);
    find.mockImplementation(async (query = {}) => answer(stashes, query));
    const mixed = stashes.map(({ id }) => id).sort();
    const fav = await loadRows({}, { sort: 'size', dir: 'asc' }, 100, [...mixed, 'gone']);
    expect(find).toHaveBeenCalledTimes(3);
    expect(find.mock.calls.every(([query]) => query!.ids!.length <= 100)).toBe(true);
    expect(ids(fav.rows)).toEqual(ids(stashes).reverse());
    expect(fav).toMatchObject({ total: 250, next: null });
  });

  it('asks for no stash, not for all, without a favorite', async () => {
    find.mockResolvedValue({ stashes: [], total: 0, next: null });
    await loadRows({}, { sort: 'changed', dir: 'desc' }, 100, []);
    expect(find.mock.calls[0]![0]).toMatchObject({ ids: [] });
  });

  it('sorts names like the server: numbers by value, ties by id', () => {
    const rows = [row(1, { sign: 'Node 10' }), row(2, { sign: 'node 9' }), row(3, { sign: 'A' })];
    expect(ids(rows.sort(comparer({ sort: 'name', dir: 'asc' })))).toEqual([
      'id-3',
      'id-2',
      'id-1',
    ]);
    const same = [row(2, { reads: 1 }), row(1, { reads: 1 })];
    expect(ids(same.sort(comparer({ sort: 'reads', dir: 'desc' })))).toEqual(['id-1', 'id-2']);
  });
});

describe('each', () => {
  it('goes on after a failure and says how many worked', async () => {
    const steps: number[] = [];
    const run = async ({ id }: { id: string }) => {
      if (id === 'id-2') throw new Error('disk is full');
    };
    const outcome = await each([row(1), row(2), row(3)], run, (n) => steps.push(n));
    expect(outcome.done.sort()).toEqual(['id-1', 'id-3']);
    expect(outcome).toMatchObject({ failed: ['id-2'], reason: 'disk is full' });
    expect(steps).toEqual([1, 2, 3]);
  });

  it('knows which ones are not there any more', async () => {
    const run = async () => {
      throw new ApiHttpError('Stash not found', 404);
    };
    expect(await each([row(1)], run)).toMatchObject({ failed: ['id-1'], gone: ['id-1'] });
  });
});

describe('findTags', () => {
  it('puts those that begin with the text first', () => {
    const tags = ['reverse-proxy', 'proxy', 'infra', 'proxmox'].map((tag) => ({ tag }));
    expect(findTags(tags, ' Prox').map(({ tag }) => tag)).toEqual([
      'proxy',
      'proxmox',
      'reverse-proxy',
    ]);
    expect(findTags(tags, '')).toHaveLength(4);
  });
});
