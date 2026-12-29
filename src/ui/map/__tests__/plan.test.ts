import { describe, expect, it } from 'vitest';
import type { Overview } from '../../../knowledge-types';
import { COLUMNS, frameOf, hits, within } from '../layout';
import { mapData } from '../model';
import { planOf } from '../plan';
import { nextSpot, spotsOf } from '../spots';
import { changed, leaf, main, measure, overview } from './sample';

const SIZES = [
  [1000, 460],
  [1200, 700],
  [1440, 656],
  [1920, 828],
  [2560, 1340],
  // Phones, a tablet, a phone held sideways.
  [320, 468],
  [375, 453],
  [360, 540],
  [390, 564],
  [412, 680],
  [768, 932],
  [960, 548],
  [667, 231],
  [999, 408],
  [844, 248],
];
const LONG = 'Deployment/of-the-North-Region with a very long name that goes on and on';
const WORD = 'Unbreakable'.repeat(8);

const plan = (data: Overview, [width, height] = SIZES[2]!) =>
  planOf(mapData(data), frameOf(width!, height!)!, measure);

/** Everything as long and as much as it gets. */
const full = overview({
  mains: Array.from({ length: 20 }, (_, cell) =>
    main(cell, {
      ...{ sign: cell % 2 ? LONG : WORD, size: 3, state: `${LONG}. `.repeat(4) },
      ...{ leaves: ['1', '2', '3', '4', '5'].map((n) => leaf(`${cell}-${n}`, LONG)) },
      ...{ more: 160, ended: 12 },
    }),
  ),
  changed: Array.from({ length: 10 }, (_, n) =>
    changed(`m${n * 2}`, {
      values: [
        { label: `${LONG} · ${LONG}`, old: WORD, now: WORD },
        { label: 'Version', old: '2.11.7', now: '2.11.9' },
      ],
      more: 5,
    }),
  ),
  loose: { items: Array.from({ length: 40 }, (_, n) => leaf(`o${n}`, LONG)), more: 4000 },
});
const STORES: [string, Overview][] = [
  ['a usual store', overview()],
  ['nothing changed', overview({ changed: [], changed_total: 0 })],
  ['long names, states and values everywhere', full],
  ['seven signs without ties', overview({ mains: overview().mains.slice(0, 7), lines: [] })],
];

describe.each(STORES)('the picture of %s', (_, store) => {
  it.each(SIZES)('has no sign on another one and no line through one at %i x %i', (w, h) => {
    const { signs, paths, frame } = plan(store, [w!, h!]);
    expect(signs).toHaveLength(store.mains.length);
    signs.forEach(({ sign, look, box }, at) => {
      expect(look.h, sign.sign).toBeLessThanOrEqual(frame.most.h);
      expect(look.w, sign.sign).toBeLessThanOrEqual(frame.most.w);
      for (const other of signs.slice(at + 1)) expect(hits(box, other.box, 4)).toBe(false);
      for (const { a, b, from, to } of paths) {
        if (sign.id !== a && sign.id !== b) expect(within(from, to, box, 2)).toBe(0);
      }
    });
  });

  it.each(SIZES)('keeps all words inside their sign and the window at %i x %i', (w, h) => {
    const { signs, foot, frame } = plan(store, [w!, h!]);
    for (const { look } of signs) {
      const inner = look.w - frame.pad.x + 1;
      for (const line of look.name) {
        expect(frame.pad.x + measure(line, look.lettering)).toBeLessThanOrEqual(inner);
      }
      for (const line of look.text) {
        expect(frame.pad.x + measure(line, frame.body)).toBeLessThanOrEqual(inner);
      }
      for (const { x, width } of look.values.flat()) {
        expect(frame.pad.x + x + width).toBeLessThanOrEqual(inner);
      }
      for (const { x, width } of look.leaves.flat()) {
        expect(look.leavesLeft + x + width).toBeLessThanOrEqual(inner);
      }
    }
    expect(foot.length).toBeLessThanOrEqual(frame.foot.rows);
    for (const { x, width } of foot.flat()) {
      expect(frame.edge + x + width).toBeLessThanOrEqual(w! - frame.edge);
    }
  });

  it.each([
    [1440, 656],
    [390, 564],
    [844, 248],
  ])('is reached as a whole by the arrow keys at %i x %i', (...size) => {
    const { keys, ...rest } = plan(store, size);
    const spots = spotsOf({ keys, ...rest });
    expect(spots.map(({ key }) => key)).toEqual(keys);
    const seen = new Set([keys[0]!]);
    for (const key of seen)
      for (const direction of ['Up', 'Down', 'Left', 'Right'] as const)
        seen.add(nextSpot(spots, key, direction) || key);
    expect(keys.filter((key) => !seen.has(key))).toEqual([]);
  });

  it.each([
    [390, 564],
    [768, 932],
    [960, 548],
  ])('has two columns for the arrow keys at %i x %i', (...size) => {
    const it = plan(store, size);
    const spots = spotsOf(it);
    const cells = new Map(it.signs.map(({ sign: { id, cell } }) => [id, cell]));
    /** Side and line, as `boxOf` has them. */
    const placeOf = (key: string) => {
      const cell = cells.get(key)!;
      const down = Math.floor(cell / COLUMNS);
      return [down % 2, (cell % COLUMNS) * 2 + Math.floor(down / 2)] as [number, number];
    };
    const lines = (side: number) =>
      [...cells.keys()].map(placeOf).flatMap(([other, line]) => (other === side ? line : []));
    for (const key of cells.keys()) {
      const [side, line] = placeOf(key);
      const [into, back] = side ? (['Left', 'Right'] as const) : (['Right', 'Left'] as const);
      expect(nextSpot(spots, key, back)).toBe('');
      const beside = nextSpot(spots, key, into);
      if (cells.has(beside)) expect(placeOf(beside)[0]).toBe(1 - side);
      if (lines(1 - side).includes(line)) expect(placeOf(beside)).toEqual([1 - side, line]);
      // Up: the names on a sign are in the way down.
      const above = nextSpot(spots, key, 'Up');
      const next = Math.max(...lines(side).filter((other) => other < line));
      if (next === line - 1) expect(placeOf(above)).toEqual([side, next]);
      const foot = spots.filter((spot) => spot.of !== key);
      if (lines(side).includes(line + 1)) {
        expect(placeOf(nextSpot(foot, key, 'Down'))).toEqual([side, line + 1]);
      }
    }
  });
});

describe('a sign', () => {
  it('on a phone says less, but its whole name before how it stands', () => {
    const names = ['Kubernetes Migration Runbook', 'Wiki'];
    const mains = names.map((sign, n) => main(n * 5, { sign, leaves: [leaf('1'), leaf('2')] }));
    const store = overview({ mains, changed: [], lines: [] });
    const said = (size: number[]) =>
      plan(store, size).signs.map(({ look }) => [look.name.join(' '), look.text.length]);
    expect(said([390, 564])).toEqual([
      ['Kubernetes Migration Runbook', 0],
      ['Wiki', 1],
    ]);
    // One line each: the start of the name.
    const [[long], [short]] = said([375, 380]) as [[string], [string]];
    expect(long).toMatch(/^Kubernetes.*…$/);
    expect(short).toBe('Wiki');
  });

  it('never moves because something was written', () => {
    const places = (store: Overview) =>
      plan(store).signs.map(({ sign: { cell }, box }) => {
        const column = cell % COLUMNS;
        const across = column === 0 ? box.x : column === 4 ? box.x + box.w : box.x + box.w / 2;
        return [cell, across, box.y + box.h / 2];
      });
    const before = places(overview());
    const after = places(full);
    before.forEach(([cell, across, down], at) => {
      expect(after[at]![0]).toBe(cell);
      // Whole pixels: half of an odd size.
      expect(Math.abs(after[at]![1]! - across!)).toBeLessThanOrEqual(1);
      expect(Math.abs(after[at]![2]! - down!)).toBeLessThanOrEqual(1);
    });
  });

  it('says the same whatever the others say', () => {
    const before = plan(overview()).signs[3]!;
    const mains = overview().mains.map((it) => (it.id === 'm3' ? it : main(it.cell, { size: 3 })));
    const others = full.changed.filter(({ id }) => id !== 'm3');
    const after = plan(overview({ mains, changed: others })).signs[3]!;
    expect(after).toEqual(before);
  });
});
