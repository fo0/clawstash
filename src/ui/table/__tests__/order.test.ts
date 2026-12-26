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
  ])('takes over %s from the old GUI', (kept, order) => {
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

  it('keeps only words the old GUI understands', () => {
    keepOrder({ sort: 'changed', dir: 'asc' });
    expect(localStorage.getItem(KEY)).toBe('updated');
    keepOrder({ sort: 'reads', dir: 'desc' });
    expect(localStorage.getItem(KEY)).toBe('updated');
    keepOrder({ sort: 'size', dir: 'desc' });
    expect(localStorage.getItem(KEY)).toBe('size');
  });
});
