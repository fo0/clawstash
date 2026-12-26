import { describe, expect, it } from 'vitest';
import { balance, flow, shorten, wrap, type Measure } from '../words';

const TYPE = { size: 10, weight: 400 };
/** Every letter is 1 wide. */
const letters: Measure = (text) => Array.from(text).length;

describe('text in lines', () => {
  it('breaks after spaces, and after a hyphen or slash between letters only', () => {
    expect(wrap('one two three', TYPE, 8, 9, letters).lines).toEqual(['one two', 'three']);
    expect(wrap('Backup-Server', TYPE, 9, 9, letters).lines).toEqual(['Backup-', 'Server']);
    expect(wrap('north/south', TYPE, 8, 9, letters).lines).toEqual(['north/', 'south']);
    expect(wrap('on 2026-12-03', TYPE, 11, 9, letters).lines).toEqual(['on', '2026-12-03']);
  });

  it('never begins a line with a lone dot or dash', () => {
    expect(wrap('Report · 2026', TYPE, 9, 9, letters).lines).toEqual(['Report ·', '2026']);
    expect(wrap('Report – 2026', TYPE, 9, 9, letters).lines).toEqual(['Report –', '2026']);
  });

  it('says that the text goes on, and that a word was too long', () => {
    const cut = wrap('one two three four', TYPE, 9, 2, letters);
    expect(cut).toMatchObject({ lines: ['one two', 'three…'], cut: true, broken: false });
    const broken = wrap('abcdefghij', TYPE, 4, 9, letters);
    expect(broken).toMatchObject({ lines: ['abcd', 'efgh', 'ij'], cut: false, broken: true });
  });

  it('keeps the letters of a surrogate pair together', () => {
    expect(wrap('𝒜𝒜𝒜', TYPE, 2, 9, letters).lines).toEqual(['𝒜𝒜', '𝒜']);
    expect(shorten('𝒜𝒜𝒜', TYPE, 2, letters)).toBe('𝒜…');
  });

  it('ends at a whole word where that costs little, without a comma before the dots', () => {
    expect(shorten('short', TYPE, 5, letters)).toBe('short');
    expect(shorten('state, that goes on', TYPE, 8, letters)).toBe('state…');
    expect(shorten('a verylongword', TYPE, 9, letters)).toBe('a verylo…');
  });

  it('makes the lines about equally long', () => {
    const text = 'one two three four five six';
    expect(wrap(text, TYPE, 23, 3, letters).lines).toEqual(['one two three four five', 'six']);
    expect(balance(text, TYPE, 23, 3, letters).lines).toEqual(['one two three', 'four five six']);
  });

  it('puts things in rows and one that is too wide on its own', () => {
    const item = (width: number) => ({ width });
    const rows = flow([item(4), item(4), item(30), item(2)], 10, 1);
    expect(rows.map((row) => row.map(({ x }) => x))).toEqual([[0, 5], [0], [0]]);
  });
});
