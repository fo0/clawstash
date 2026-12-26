import { describe, it, expect } from 'vitest';
import { MAX_LINKS } from '../knowledge/link-store';
import { checkLinkRows, checkPlaceRows } from '../import-knowledge';

const AT = '2026-01-02T00:00:00.000Z';
const ids = new Set(['a', 'b', 'c']);
const link = (over: Record<string, unknown> = {}) => ({
  stash_id: 'a',
  target_id: 'b',
  kind: 'see',
  created_by: 'agent',
  created_at: AT,
  ...over,
});
const place = (over: Record<string, unknown> = {}) => ({
  stash_id: 'a',
  cell: 0,
  placed_at: AT,
  ...over,
});

describe('checkLinkRows', () => {
  it('keeps every row an export writes', () => {
    const rows = [link(), link({ target_id: 'c', kind: 'part_of' }), link({ stash_id: 'c' })];
    expect(checkLinkRows(rows, ids)).toEqual({ rows, skipped: 0 });
  });

  it.each([
    ['a link to itself', link({ target_id: 'a' })],
    ['an unknown stash', link({ stash_id: 'gone' })],
    ['an unknown target', link({ target_id: 'gone' })],
    ['a bad kind', link({ kind: 'likes' })],
    ['a missing kind', link({ kind: undefined })],
    ['an id of the wrong type', link({ target_id: { toString: 'b' } })],
    ['a date that is none', link({ created_at: 'yesterday' })],
    ['a creator of the wrong type', link({ created_by: ['agent'] })],
    ['null', null],
    ['a string', 'a'],
    ['a list', ['a', 'b', 'see']],
  ])('skips %s and keeps its neighbour', (_name, bad) => {
    const good = link({ stash_id: 'b', target_id: 'c' });
    expect(checkLinkRows([bad, good], ids)).toEqual({ rows: [good], skipped: 1 });
  });

  it('keeps the first of two links between the same pair', () => {
    const { rows, skipped } = checkLinkRows([link(), link({ kind: 'replaces' })], ids);
    expect(rows.map((r) => r.kind)).toEqual(['see']);
    expect(skipped).toBe(1);
  });

  it('drops unknown fields, so they never reach the insert', () => {
    expect(checkLinkRows([link({ extra: 1 })], ids).rows).toEqual([link()]);
  });

  it('keeps no more links of one stash than a write may set', () => {
    const many = new Set(Array.from({ length: 40 }, (_, i) => `s${i}`));
    const rows = [...many].slice(1).map((id) => link({ stash_id: 's0', target_id: id }));
    const checked = checkLinkRows(rows, many);
    expect(checked.rows).toHaveLength(MAX_LINKS);
    expect(checked.skipped).toBe(rows.length - MAX_LINKS);
  });

  it('counts a flood of junk without reading all of it', () => {
    let read = 0;
    const junk = {
      get stash_id() {
        read++;
        return 1;
      },
    };
    expect(checkLinkRows(new Array(1_000_000).fill(junk), ids)).toEqual({
      rows: [],
      skipped: 1_000_000,
    });
    expect(read).toBeLessThanOrEqual(ids.size * MAX_LINKS);
  });
});

describe('checkPlaceRows', () => {
  it('keeps every row an export writes', () => {
    const rows = [place(), place({ stash_id: 'b', cell: 19 })];
    expect(checkPlaceRows(rows, ids)).toEqual({ rows, skipped: 0 });
  });

  it.each([
    ['a cell taken twice', place({ stash_id: 'b' })],
    ['a stash placed twice', place({ cell: 1 })],
    ['an unknown stash', place({ stash_id: 'gone', cell: 1 })],
    ['a cell below the map', place({ stash_id: 'b', cell: -1 })],
    ['a cell beyond the map', place({ stash_id: 'b', cell: 20 })],
    ['a fraction of a cell', place({ stash_id: 'b', cell: 1.5 })],
    ['a cell as text', place({ stash_id: 'b', cell: '1' })],
    ['a missing date', place({ stash_id: 'b', cell: 1, placed_at: undefined })],
  ])('skips %s; the first row wins', (_name, bad) => {
    expect(checkPlaceRows([place(), bad], ids)).toEqual({ rows: [place()], skipped: 1 });
  });
});
