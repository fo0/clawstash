// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { keepOrder, orderOf, turned } from '../order';

const KEY = 'clawstash_sort';
const none = { sort: '', dir: '' } as const;

beforeEach(() => localStorage.clear());

describe('order of the table', () => {
  it('is newest first when nothing is known', () => {
    expect(orderOf(none)).toEqual({ sort: 'changed', dir: 'desc' });
  });

  it.each([
    ['updated', { sort: 'changed', dir: 'desc' }],
    ['created', { sort: 'created', dir: 'desc' }],
    ['name', { sort: 'name', dir: 'asc' }],
    ['size', { sort: 'size', dir: 'desc' }],
    ['nonsense', { sort: 'changed', dir: 'desc' }],
  ])('begins with %s, as an install before #860 kept it', (kept, order) => {
    localStorage.setItem(KEY, kept);
    expect(orderOf(none)).toEqual(order);
  });

  it('follows the address before the browser', () => {
    localStorage.setItem(KEY, 'name');
    expect(orderOf({ sort: 'size', dir: 'asc' })).toEqual({ sort: 'size', dir: 'asc' });
    // A direction belongs to the column it was given for.
    expect(orderOf({ sort: '', dir: 'desc' })).toEqual({ sort: 'name', dir: 'asc' });
  });

  it('turns round on the second click', () => {
    const size = turned({ sort: 'changed', dir: 'desc' }, 'size');
    expect(size).toEqual({ sort: 'size', dir: 'desc' });
    expect(turned(size, 'size')).toEqual({ sort: 'size', dir: 'asc' });
    expect(turned(size, 'name')).toEqual({ sort: 'name', dir: 'asc' });
  });

  it('keeps column and direction for the next visit', () => {
    localStorage.setItem(KEY, 'name');
    keepOrder({ sort: 'reads', dir: 'asc' });
    expect(orderOf(none)).toEqual({ sort: 'reads', dir: 'asc' });
  });

  it.each(['{', '{}', '{"sort":"nonsense","dir":"asc"}', '{"sort":["name"]}'])(
    'is newest first when %s was kept',
    (raw) => {
      localStorage.setItem(KEY, raw);
      expect(orderOf(none)).toEqual({ sort: 'changed', dir: 'desc' });
    },
  );
});
