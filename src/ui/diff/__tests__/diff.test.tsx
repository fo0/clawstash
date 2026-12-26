// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { blocksOf, countOf, linesOf, marksOf, wordsOf } from '../blocks';
import { Lines, linesFor, PlusMinus } from '../Lines';

afterEach(cleanup);

describe('lines', () => {
  it('finds the blocks that changed and counts them', () => {
    const [old, now] = [linesOf('a\nb\nc\nd'), linesOf('a\nB\nc\nd\ne')];
    const blocks = blocksOf(old, now);
    expect(blocks).toEqual([
      { from: 1, less: 1, to: 1, plus: 1 },
      { from: 4, less: 0, to: 4, plus: 1 },
    ]);
    expect(countOf(blocks)).toEqual({ plus: 2, less: 1 });
    expect([...marksOf(old, now, blocks).keys()]).toEqual([1, 4]);
  });
  it('names the words that changed within a line', () => {
    const { old, now } = wordsOf('limit is 64 MB', 'limit is 100 MB')!;
    expect(old.filter((it) => it.on).map((it) => it.text)).toEqual(['64']);
    expect(now.filter((it) => it.on).map((it) => it.text)).toEqual(['100']);
  });
  it('stays fast on a long text', () => {
    const lines = Array.from({ length: 200_000 }, (_, i) => `line ${i}`);
    const now = lines.map((line, i) => (i === 100_000 ? 'other' : line));
    const start = performance.now();
    expect(countOf(blocksOf(lines, now))).toEqual({ plus: 1, less: 1 });
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('Lines', () => {
  const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
  const after = before.map((line, i) => (i === 9 ? '<b>line</b> 10' : line));
  const both = { before, after, blocks: blocksOf(before, after) };

  it('folds what did not change', () => {
    const shown = linesFor(both).map(({ kind, no, text }) => (kind === 'gap' ? text : [kind, no]));
    expect(shown).toEqual([
      '6 unchanged',
      ['same', 7],
      ['same', 8],
      ['same', 9],
      ['del', 10],
      ['add', 10],
      ['same', 11],
      ['same', 12],
      ['same', 13],
      '7 unchanged',
    ]);
  });
  it('shows the text as text and counts it', () => {
    const { container } = render(
      <>
        <PlusMinus count={countOf(both.blocks)} />
        <Lines {...both} />
      </>,
    );
    expect(container.querySelector('.t-pm')?.textContent).toBe('+1−1');
    expect(container.querySelector('.t-add .t-tx')?.textContent).toBe('<b>line</b> 10');
    expect(container.querySelector('.t-tx b')).toBeNull();
  });
});
