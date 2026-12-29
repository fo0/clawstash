import { describe, expect, it } from 'vitest';
import { boxOf, COLUMNS, frameOf, hits, pathsOf, within, type Box } from '../layout';
import { nextSpot, type Direction, type Spot } from '../spots';

const SIZES = [
  [1000, 500],
  [1200, 700],
  [1440, 656],
  [1920, 828],
  [2560, 1340],
  [3840, 2000],
];
/** What is left of a phone, small and large, a tablet held upright and half a window. */
const TALL = [
  [320, 468],
  [360, 460],
  [375, 453],
  [360, 540],
  [390, 564],
  [412, 680],
  [430, 680],
  [640, 517],
  [768, 932],
  [820, 1088],
  [999, 700],
];
/** A phone held sideways, and a window with no room for ten signs that say how they stand. */
const LOW = [
  [667, 231],
  [800, 388],
  [999, 408],
  [960, 508],
  [740, 268],
  [844, 248],
];
const CELLS = Array.from({ length: 20 }, (_, cell) => cell);

describe('places on the map', () => {
  it('has two columns where five find no room, and no plane where it is too low for both', () => {
    expect(frameOf(1000, 500)!.columns).toBe(COLUMNS);
    for (const [width, height] of TALL) expect(frameOf(width!, height!)!.columns).toBe(2);
    for (const [width, height] of LOW) expect(frameOf(width!, height!)!.columns).toBe(COLUMNS);
    expect(frameOf(1400, 280)).toBeNull();
    expect(frameOf(375, 350)).toBeNull();
    expect(frameOf(844, 200)).toBeNull();
  });

  it('is the same as ever on a wide window', () => {
    const { step, lane, most, scale, names, body, small, pad, foot } = frameOf(1440, 656)!;
    expect({ lane, most, pad, foot: [foot.y, foot.h, foot.rows] }).toEqual({
      ...{ lane: 44.64, most: { w: 245, h: 104 }, pad: { x: 10, y: 7 } },
      foot: [561, 95, 4],
    });
    expect([step, scale].map((it) => it.toFixed(3))).toEqual(['123.333', '0.856']);
    expect([body.line, small.line, names[1].size, names[1].most]).toEqual([18, 17, 15.5, 2]);
  });

  it.each([...SIZES, ...TALL, ...LOW])(
    'keeps the largest signs apart and on the plane at %i x %i',
    (width, height) => {
      const frame = frameOf(width, height)!;
      const boxes = CELLS.map((cell) => boxOf(frame, cell, frame.most.w, frame.most.h));
      const air = width < 1000 ? 4 : 8;
      boxes.forEach((box, cell) => {
        expect(box.x).toBeGreaterThanOrEqual(frame.edge);
        expect(box.x + box.w).toBeLessThanOrEqual(width - frame.edge);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.h).toBeLessThanOrEqual(frame.plane);
        for (const other of boxes.slice(cell + 1)) expect(hits(box, other, air)).toBe(false);
      });
    },
  );

  it.each([...TALL, ...LOW])('never has letters too small to read at %i x %i', (width, height) => {
    const { names, body, small, foot } = frameOf(width, height)!;
    for (const { size } of Object.values(names)) expect(size).toBeGreaterThanOrEqual(14.5);
    for (const { size } of [body, small, foot.type]) expect(size).toBeGreaterThanOrEqual(12);
  });

  it('makes a band of two by two signs of each column on a narrow window', () => {
    const frame = frameOf(390, 564)!;
    const at = (cell: number) => {
      const { x, y } = boxOf(frame, cell, 100, 30);
      return [x === frame.edge ? 'left' : x + 100 === 390 - frame.edge ? 'right' : x, y];
    };
    const line = (n: number) => Math.round((n + 0.5) * frame.step - 15);
    // The first column from top to bottom, then the first sign of the second one.
    expect([0, 5, 10, 15, 1].map(at)).toEqual([
      ['left', line(0)],
      ['right', line(0)],
      ['left', line(1)],
      ['right', line(1)],
      ['left', line(2)],
    ]);
    expect(at(19)).toEqual(['right', line(9)]);
  });

  it('gives a sign its middle by the cell, whatever its size; the outer ones their edge', () => {
    const frame = frameOf(1440, 656)!;
    for (const cell of CELLS) {
      const [small, large] = [boxOf(frame, cell, 100, 40), boxOf(frame, cell, 200, 80)];
      expect(small.y + 20).toBe(large.y + 40);
      const column = cell % COLUMNS;
      if (column === 0) expect(small.x).toBe(large.x);
      else if (column === COLUMNS - 1) expect(small.x + 100).toBe(large.x + 200);
      else expect(small.x + 50).toBe(large.x + 100);
    }
  });
});

describe('lines', () => {
  const box = (x: number, y: number, w = 100, h = 40): Box => ({ x, y, w, h });
  const line = { a: 'a', b: 'b', weight: 1, why: '', why_back: '' };
  const paths = (others: Record<string, Box>, to = box(400, 0)) =>
    pathsOf([line], new Map(Object.entries({ a: box(0, 0), b: to, ...others })));

  it('run from edge to edge', () => {
    expect(paths({})).toEqual([
      { a: 'a', b: 'b', weight: 1, from: { x: 100, y: 20.5 }, to: { x: 400, y: 20.5 } },
    ]);
  });

  it('go around a sign where they can, and are left out where they cannot', () => {
    const low = box(200, 22, 100, 40);
    const [path] = paths({ low });
    expect(within(path!.from, path!.to, low)).toBe(0);
    expect(paths({ between: box(200, -200, 100, 400) })).toEqual([]);
  });

  it('are left out when one end is not on the map', () => {
    expect(pathsOf([line], new Map([['a', box(0, 0)]]))).toEqual([]);
  });
});

describe('the arrow keys', () => {
  const spot = (key: string, x: number, y: number, more: Partial<Spot> = {}): Spot => ({
    ...{ key, x, y, w: 100, h: 60 },
    ...more,
  });
  const name = (key: string, x: number, y: number, of: string) =>
    spot(key, x, y, { of, w: 30, h: 15 });
  const spots = [
    ...[spot('a', 0, 0), spot('b', 200, 40), spot('c', 0, 100)],
    ...[name('a1', 0, 40, 'a'), name('a2', 50, 40, 'a')],
    ...[spot('f1', 0, 300, { row: 0, h: 20 }), spot('f2', 120, 300, { row: 0, h: 20 })],
    spot('g1', 0, 320, { row: 1, h: 20 }),
  ];
  const walk = (from: string, ...way: Direction[]) =>
    way.reduce((key, direction) => nextSpot(spots, key, direction) || key, from);

  it('go to the nearest sign in that direction', () => {
    expect(walk('a', 'Right')).toBe('b');
    expect(walk('b', 'Left')).toBe('a');
    expect(walk('c', 'Up')).toBe('a');
    expect(nextSpot(spots, 'a', 'Up')).toBe('');
  });

  it('go into the names on a sign and out of them again', () => {
    expect(walk('a', 'Down')).toBe('a1');
    expect(walk('a', 'Down', 'Right')).toBe('a2');
    expect(walk('a', 'Down', 'Right', 'Right')).toBe('b');
    expect(walk('a', 'Down', 'Up')).toBe('a');
    expect(walk('a', 'Down', 'Down')).toBe('c');
  });

  it('go on to the foot, along its lines and back', () => {
    expect(walk('c', 'Down')).toBe('f1');
    expect(walk('f1', 'Right')).toBe('f2');
    expect(walk('f1', 'Down')).toBe('g1');
    expect(walk('g1', 'Up', 'Up')).toBe('c');
    expect(nextSpot(spots, 'f2', 'Right')).toBe('');
  });

  it('reach everything, also on the largest map', () => {
    const frame = frameOf(1440, 656)!;
    const all = CELLS.map((cell) => ({ key: `${cell}`, ...boxOf(frame, cell, 150, 60) }));
    const seen = new Set(['0']);
    for (const key of seen)
      for (const direction of ['Up', 'Down', 'Left', 'Right'] as const) {
        const next = nextSpot(all, key, direction);
        if (next) seen.add(next);
      }
    expect(seen.size).toBe(20);
  });

  it('begin at the first sign when the last one is gone', () => {
    expect(nextSpot(spots, 'gone', 'Down')).toBe('a');
    expect(nextSpot([], 'gone', 'Down')).toBe('');
  });
});
