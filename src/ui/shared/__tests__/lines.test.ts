import { describe, expect, it } from 'vitest';
import { keepEnds, lineAt, startOf, withPlainEnds } from '../lines';

/** A short text of the letters given, the same for the same seed. */
function randomText(random: () => number, parts: readonly string[], most: number): string {
  return Array.from(
    { length: Math.floor(random() * most) },
    () => parts[Math.floor(random() * parts.length)],
  ).join('');
}
function seeded(seed: number) {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
}

describe('the place of a line', () => {
  it('is where it starts, for one past the end the last line', () => {
    expect([1, 2, 3, 9].map((line) => startOf('ab\n\ncd', line))).toEqual([0, 3, 4, 4]);
    expect(startOf('ab', 5)).toBe(0);
    expect([0, 2, 3, 4].map((at) => lineAt('ab\n\ncd', at))).toEqual([1, 1, 2, 3]);
  });
});

describe('line ends', () => {
  it.each([
    ['a letter in a file of CRLF', 'a\r\nb\r\nc\r\n', 'a\nbX\nc\n', 'a\r\nbX\r\nc\r\n'],
    ['a new line in it', 'a\r\nb\r\n', 'a\nnew\nb\n', 'a\r\nnew\r\nb\r\n'],
    ['a line that goes', 'a\r\nb\r\nc', 'a\nc', 'a\r\nc'],
    ['lone CR', 'a\rb\rc', 'a\nX\nb\nc', 'a\rX\rb\rc'],
    [
      'mixed, untouched ones stay',
      'a\nb\r\nc\nd\r\ne\r\n',
      'a\nb\nC\nd\ne\n',
      'a\nb\r\nC\nd\r\ne\r\n',
    ],
    [
      'mixed, a new one takes the most used',
      'a\nb\r\nc\r\n',
      'a\nnew\nb\nc\n',
      'a\nnew\r\nb\r\nc\r\n',
    ],
    ['two changes far apart', 'a\r\nb\nc\r\nd\ne\r\n', 'A\nb\nc\nd\nE\n', 'A\r\nb\nc\r\nd\nE\r\n'],
    ['a file of LF', 'a\nb', 'a\nb\nc', 'a\nb\nc'],
    ['everything gone', 'a\r\nb', '', ''],
  ])('%s', (_what, old, written, want) => {
    expect(keepEnds(old, written)).toBe(want);
  });

  it('never change the text that was written', () => {
    const random = seeded(7);
    for (let i = 0; i < 4000; i++) {
      const old = randomText(random, ['a', 'b', '\n', '\r\n', '\r'], 14);
      const written = randomText(random, ['a', 'b', '\n'], 14);
      expect(withPlainEnds(keepEnds(old, written)), JSON.stringify([old, written])).toBe(written);
      expect(keepEnds(old, withPlainEnds(old))).toBe(old);
    }
  });
});
