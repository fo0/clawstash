import { expect, it } from 'vitest';
import { count, some } from '../count';

it('writes a number for people, with its noun where it has one', () => {
  expect(count(1174)).toBe('1,174');
  expect(some(1, 'file')).toBe('1 file');
  expect(some(0, 'file')).toBe('0 files');
  expect(some(5000, 'stash', 'stashes')).toBe('5,000 stashes');
});
