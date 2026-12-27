import { describe, expect, it } from 'vitest';
import { columnsFor, GAP, pack, startOf, WIDEST, type Packed, type Piece } from '../pack';

/** Pieces one below the other. A number is a paragraph of this height. */
function column(...parts: (number | (Partial<Piece> & { high: number }))[]): Piece[] {
  let y = 0;
  return parts.map((part) => {
    const { high, ...more } = typeof part === 'number' ? { high: part } : part;
    const top = y;
    y += high;
    return { top, bottom: y, cut: 0, ...more };
  });
}
const table = (rows: number, high: number, head: number): Piece[] =>
  column(
    head,
    ...Array.from({ length: rows }, (_, i) => ({
      high,
      cut: i === 0 ? 4 : Math.min(i, rows - i) < 2 ? 2 : 0.2,
      lead: i ? head : 0,
    })),
  );

/** Height of every column but one with a single piece that is too high anyway. */
function heights(pieces: Piece[], { starts }: Packed): number[] {
  return starts.map((start, k) => {
    const end = (starts[k + 1] ?? pieces.length) - 1;
    const [first, last] = [pieces[start], pieces[end]];
    return last.bottom - first.top + (first.lead ?? 0) + (last.tail ?? 0);
  });
}

describe('pack', () => {
  it('has nothing to do for no pieces and no height', () => {
    expect(pack([], { height: 500, across: 2 })).toEqual({ starts: [], columns: 0 });
    expect(pack(column(10, 10), { height: 0, across: 2 })).toEqual({ starts: [0], columns: 1 });
  });

  it('leaves a short text in one column', () => {
    expect(pack(column(60, 60, 60), { height: 500, across: 3 }).starts).toEqual([0]);
  });

  it('shares a text of one page between its columns', () => {
    const pieces = column(100, 100, 100, 100, 100, 100);
    const { starts } = pack(pieces, { height: 500, across: 2 });
    expect(starts).toHaveLength(2);
    expect(Math.max(...heights(pieces, { starts, columns: 2 }))).toBeLessThanOrEqual(400);
  });

  it('never ends a column on a heading', () => {
    const pieces = column(400, { high: 40, cut: -0.02 }, { high: 300, cut: 4 }, 100);
    expect(pack(pieces, { height: 460, across: 2 }).starts[1]).toBe(1);
  });

  it('takes a table apart under its repeated head, and leaves no row alone', () => {
    const pieces = table(20, 40, 40);
    const packed = pack(pieces, { height: 400, across: 2 });
    expect(packed.starts.length).toBeGreaterThan(2);
    for (const high of heights(pieces, packed)) expect(high).toBeLessThanOrEqual(400);
    const ends = [...packed.starts.slice(1), pieces.length];
    packed.starts.forEach((start, k) => expect(ends[k] - start).toBeGreaterThan(1));
  });

  it('keeps a table whole where that leaves no hole', () => {
    const rows = table(6, 40, 40).map((piece) => ({
      ...piece,
      top: piece.top + 380,
      bottom: piece.bottom + 380,
    }));
    expect(pack([...column(380), ...rows], { height: 400, across: 2 }).starts).toEqual([0, 1]);
  });

  it('gives a piece that is higher than a column as many as it needs', () => {
    const { starts, columns } = pack(column(100, 1100, 100), { height: 500, across: 2 });
    expect(starts).toEqual([0, 1, 2]);
    expect(columns).toBe(5);
  });

  it('rather starts a second file anew than tearing it', () => {
    const pieces = column(320, { high: 100, opens: true }, 100, 100, 100);
    expect(pack(pieces, { height: 500, across: 2 }).starts).toEqual([0, 1]);
  });

  it('counts the columns that are taken, and shares nothing out before a sheet', () => {
    const pieces = column(100, 100, 100, 100);
    expect(pack(pieces, { height: 500, across: 2, taken: 1 }).columns).toBe(1);
    expect(pack(pieces, { height: 500, across: 2, follows: true }).columns).toBe(1);
  });

  it('fills the first pages and leaves what is empty to the last one', () => {
    const lines = column(...Array.from({ length: 480 }, (_, i) => ({ high: 21, cut: i && 0.05 })));
    const all = heights(lines, pack(lines, { height: 546, across: 3 }));
    for (const high of all.slice(0, 15)) expect(high).toBeGreaterThan(500);
  });

  it('holds for any text: all pieces in order, no column too high, no heading at its end', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 300; run++) {
      let head = false;
      const pieces = column(
        ...Array.from({ length: 1 + Math.floor(random() * 60) }, () => {
          const cut = head ? 4 : random() * 0.5;
          head = !head && random() < 0.2;
          return { high: head ? 30 : 10 + random() * 260, cut };
        }),
      );
      const across = 1 + Math.floor(random() * 4);
      const taken = Math.floor(random() * across);
      const height = 420 + random() * 500;
      const packed = pack(pieces, { height, across, taken, follows: random() < 0.3 });
      const { starts, columns } = packed;
      expect(starts[0]).toBe(0);
      expect(columns).toBe(starts.length);
      starts.forEach((start, k) => k && expect(start).toBeGreaterThan(starts[k - 1]));
      for (const high of heights(pieces, packed)) expect(high).toBeLessThanOrEqual(height);
      for (const start of starts.slice(1)) expect(pieces[start].cut).toBeLessThan(4);
    }
  });

  it('is quick for a text as long as columns are made for', () => {
    const lines = column(...Array.from({ length: 2000 }, () => ({ high: 21, cut: 0.05 })));
    const began = performance.now();
    pack(lines, { height: 900, across: 4 });
    expect(performance.now() - began).toBeLessThan(250);
  });
});

describe('columnsFor', () => {
  it('has as many columns as can be read well', () => {
    expect([500, 900, 1384, 1864, 2500].map((width) => columnsFor(width).across)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    const { across, width } = columnsFor(1384);
    expect(across * width + (across - 1) * GAP).toBeLessThanOrEqual(1384);
  });

  it('takes fewer for a wide table, and lets one column grow for it only', () => {
    expect(columnsFor(1384, 600).across).toBe(2);
    expect(columnsFor(1100, 600)).toEqual({ across: 1, width: WIDEST });
    expect(columnsFor(1100, 1000)).toEqual({ across: 1, width: 1000 });
  });
});

describe('columnsFor with a limit', () => {
  it('has no more than that, and each as wide as there is room', () => {
    expect(columnsFor(1384, 0, 1, 2)).toEqual({ across: 2, width: 670 });
    expect(columnsFor(2 * WIDEST + GAP, 0, 1, 2)).toEqual({ across: 2, width: WIDEST });
  });

  it('has fewer where they do not fit or a table needs the width', () => {
    expect(columnsFor(780, 0, 1, 2)).toEqual({ across: 1, width: 780 });
    expect(columnsFor(1384, 700, 1, 2)).toEqual({ across: 1, width: WIDEST });
    expect(columnsFor(900, 0, 1, 2)).toEqual(columnsFor(900));
  });
});

describe('startOf', () => {
  it('never lays a sheet across two pages', () => {
    expect(startOf(1, 2, 3)).toBe(1);
    expect(startOf(2, 2, 3)).toBe(3);
    expect(startOf(0, 3, 3)).toBe(0);
  });
});
