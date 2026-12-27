import { describe, expect, it } from 'vitest';
import { bestFreeCell, CELLS, isBehind, place, type Line } from '../placement';

function finish<T>(search: Generator<void, T>): T {
  for (;;) {
    const step = search.next();
    if (step.done) return step.value;
  }
}

/** A hub with four spokes, a chain and signs without a line. */
const LINES: Line[] = [
  [0, 1, 0.6],
  [0, 2, 0.5],
  [0, 3, 0.4],
  [0, 4, 0.3],
  [5, 6, 0.6],
  [6, 7, 0.6],
];

describe('place', () => {
  it('gives every sign its own cell, the same ones each time', () => {
    const cells = finish(place(20, LINES));
    expect([...cells].sort((a, b) => a - b)).toEqual(Array.from({ length: CELLS }, (_, i) => i));
    expect(finish(place(20, LINES))).toEqual(cells);
  });

  it('leaves no line behind a sign where that is possible', () => {
    const cells = finish(place(12, LINES));
    expect(LINES.filter(([a, b]) => isBehind(cells[a], cells[b], cells))).toEqual([]);
  });

  it('fills the top first, signs without a line at the edges', () => {
    expect(finish(place(2, [])).sort((a, b) => a - b)).toEqual([0, 4]);
    expect(finish(place(5, [])).every((cell) => cell % 5 === 0 || cell % 5 === 4)).toBe(true);
  });

  it('takes any seed, no signs, and lines to nowhere', () => {
    expect(finish(place(0, []))).toEqual([]);
    const odd: Line[] = [
      [0, 0, 1],
      [0, 9, 1],
    ];
    expect(new Set(finish(place(3, odd, 0))).size).toBe(3);
    expect(() => finish(place(21, []))).toThrow(RangeError);
  });

  it('pauses while it searches', () => {
    let pauses = 0;
    for (const _pause of place(20, LINES)) pauses++;
    expect(pauses).toBeGreaterThan(1);
  });
});

describe('bestFreeCell', () => {
  it('finds the cell a sign was taken from', () => {
    const cells = finish(place(20, LINES));
    // The hub leaves: it becomes the new sign, behind the 19 others.
    const lines = LINES.map(([a, b, w]): Line => [a === 0 ? 19 : a - 1, b - 1, w]);
    expect(bestFreeCell(cells.slice(1), lines)).toBe(cells[0]);
  });

  it('stays near its ties and off their lines', () => {
    // Cells 0 and 2 are tied, 1 lies between them in height.
    const cell = bestFreeCell([0, 10], [[0, 2, 0.6]])!;
    expect(isBehind(0, cell, [10])).toBe(false);
    expect([1, 5, 6]).toContain(cell);
  });

  it('takes one of the cells it may choose from, or none', () => {
    expect(bestFreeCell([0, 10], [[0, 2, 0.6]], [0, 13, 19])).toBe(13);
    expect(bestFreeCell([0, 10], [[0, 2, 0.6]], [0, 10])).toBeNull();
  });

  it('is null on a full map', () => {
    expect(
      bestFreeCell(
        Array.from({ length: CELLS }, (_, i) => i),
        [],
      ),
    ).toBeNull();
  });
});

describe('isBehind', () => {
  it.each([
    [0, 10, [5], true],
    [0, 10, [0, 10], false],
    [0, 10, [6], false],
    [0, 5, [], false],
  ])('%i to %i with %j: %s', (a, b, taken, behind) => {
    expect(isBehind(a, b, taken)).toBe(behind);
  });
});
