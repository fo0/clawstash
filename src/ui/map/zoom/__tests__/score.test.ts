import { describe, expect, it } from 'vitest';
import type { Overview } from '../../../../knowledge-types';
import { leaf, main, measure, overview } from '../../__tests__/sample';
import { frameOf } from '../../layout';
import { mapData } from '../../model';
import { planOf } from '../../plan';
import { castOf, homeOf } from '../cast';
import { DEPTH, scoreOf, turned, valuesAt, type Track } from '../score';

const NOW = Date.parse('2026-12-20T10:00:00.000Z');
const frame = frameOf(1440, 656)!;
const plan = (more: Partial<Overview>) => planOf(mapData(overview(more)), frame, measure);
const NONE = { changed: [], lines: [], loose: { items: [], more: 0 } };

/** Twenty signs; then one is gone, one has come, one has grown; then nothing changes any more. */
const first = overview().mains;
const later = [
  ...first.filter(({ cell }) => cell !== 4 && cell !== 1),
  main(1, { size: 3 }),
  main(4, { id: 'new', name: 'Newcomer in the cellar', sign: 'Newcomer' }),
];
const plans = [plan({}), plan({ ...NONE, mains: later }), plan({ ...NONE, mains: later })];
const cast = castOf(plans, measure);
const score = scoreOf(cast, [43, 21, 21], NOW);
const trackOf = (key: string) => score.tracks.find((it) => it.key === key)!;
const opacity = (track: Track, level: number) => valuesAt(track, level)[0]!;

describe('the score', () => {
  it('has the plan of a level on it, and each thing once', () => {
    const keys = score.tracks.map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
    plans.forEach(({ signs }, level) => {
      const shown = cast.signs.filter(({ key }) => opacity(trackOf(key), level) === 1);
      expect(shown.map(({ key }) => key).sort()).toEqual(signs.map((it) => it.sign.id).sort());
      for (const { sign, box, look } of signs) {
        expect(valuesAt(trackOf(sign.id), level)).toEqual([1, box.x, box.y, box.w, box.h, 0]);
        const { names, bodies, leaves } = cast.signs.find(({ key }) => key === sign.id)!;
        const seen = (list: { key: string }[]) =>
          list.filter(({ key }) => opacity(trackOf(key), level) === 1);
        expect(seen(names).map((it) => (it as (typeof names)[0]).what.text)).toEqual(look.name);
        expect(seen(bodies)).toHaveLength(look.text.length + look.values.length > 0 ? 1 : 0);
        expect(seen(leaves)).toHaveLength(look.leaves.flat().length);
      }
    });
  });

  it('keeps a line whose ends change their order', () => {
    const lines = overview().lines.map((line) => ({
      ...line,
      ...{ a: line.b, b: line.a, why: line.why_back, why_back: line.why },
    }));
    const [one, other] = [plan({}), plan({ lines })];
    const drawn = castOf([one, other], measure).lines;
    expect(one.paths.length).toBeGreaterThan(0);
    expect(drawn).toHaveLength(one.paths.length);
    for (const { places } of drawn) expect(places[1]).toEqual(places[0]);
  });

  it('leaves alone what stays', () => {
    expect(score.changes[0]!.some(({ key }) => key.startsWith('m2'))).toBe(false);
    expect(score.changes[1]).toEqual([]);
  });

  it('lets one go to the viewer before the next one comes up in its cell', () => {
    const [old, fresh] = [trackOf('m4'), trackOf('new')];
    for (let level = 0; level <= 1; level += 0.05) {
      expect(Math.min(opacity(old, level), opacity(fresh, level))).toBe(0);
    }
    expect(valuesAt(old, 0.6)[5]).toBeCloseTo(DEPTH);
    expect(valuesAt(fresh, 0.6)[5]).toBeLessThan(0);
    // The words on it are those it had, and fade with it.
    expect(opacity(trackOf(cast.signs.find(({ key }) => key === 'm4')!.names[0]!.key), 1)).toBe(1);
  });

  it('keeps a name in sight while it takes another size', () => {
    const names = cast.signs.find(({ key }) => key === 'm1')!.names.map(({ key }) => trackOf(key));
    expect(names).toHaveLength(2);
    for (let level = 0; level <= 1; level += 0.05) {
      const [small, large] = names.map((it) => valuesAt(it, level));
      expect(Math.max(small![0]!, large![0]!)).toBeGreaterThan(0.99);
      // As large as the other one, and in the same place.
      expect(small![3]! * frame.names[1].size).toBeCloseTo(large![3]! * frame.names[3].size);
      expect(small!.slice(1, 3)).toEqual(large!.slice(1, 3));
    }
  });

  it('leads a word to another line along the lower one, past no other', () => {
    const word = (from: number[], to: number[]): Track => ({
      ...trackOf(cast.signs[0]!.names[0]!.key),
      keys: [from, to],
    });
    const [above, below] = [
      [1, 90, 0, 1],
      [1, 0, 20, 1],
    ];
    const [down, up] = [word(above, below), word(below, above)];
    for (let level = 0; level <= 1; level += 0.05) {
      const [, x, y] = valuesAt(down, level);
      if (x! < 89) expect(y).toBeGreaterThan(12);
      valuesAt(up, 1 - level).forEach((value, i) =>
        expect(value).toBeCloseTo(valuesAt(down, level)[i]!),
      );
    }
  });

  it('is the same way back, without a jump', () => {
    for (const track of score.tracks) {
      for (let level = 0.01; level < 2; level += 0.01) {
        const [a, b] = [valuesAt(track, level - 0.01), valuesAt(track, level)];
        a.forEach((value, i) => {
          const whole = Math.abs(track.keys[0]![i]! - track.keys[1]![i]!);
          expect(Math.abs(b[i]! - value)).toBeLessThanOrEqual(whole * 0.06 + 1e-9);
        });
      }
    }
  });

  it('waits where nothing is known yet', () => {
    const alone = scoreOf(castOf([undefined, plans[0], undefined], measure), [undefined, 43], NOW);
    expect(alone.known).toEqual([1, 1]);
    expect(alone.changes).toEqual([[], []]);
  });

  it('fades the empty foot and says when there is nothing', () => {
    const window = { days: 1, from: '2026-12-19T10:00:00.000Z', inside: 0 };
    const none = plan({ ...NONE, mains: [], window });
    const { tracks } = scoreOf(castOf([plans[0], none], measure), [43, 0], NOW);
    const at = (key: string) => tracks.find((it) => it.key === key)!.keys.map(([value]) => value);
    expect([at('foot'), at('calm')]).toEqual([
      [1, 0],
      [0, 1],
    ]);
  });
});

it('draws at rest where a thing is, or unseen where it will come up', () => {
  const sign = cast.signs.find(({ key }) => key === 'new')!;
  expect(homeOf(sign, 0)).toEqual(sign.places[1]);
  const m7 = castOf(
    [plan({}), plan({ mains: [main(7, { leaves: [leaf('l2')] })] })],
    measure,
  ).signs.find(({ key }) => key === 'm7')!;
  expect(m7.leaves.every((it) => homeOf(it, 1).length === 2)).toBe(true);
});

describe('a turn of the wheel', () => {
  it('leads one level on, and past those with the same picture', () => {
    expect(score.axis).toEqual([0, 1, 1.04]);
    expect(turned(score.axis, 0, 1)).toEqual({ level: 1, beyond: 0 });
    expect(turned(score.axis, 0.5, 0.25)).toEqual({ level: 0.75, beyond: 0 });
    expect(turned(score.axis, 1, 0.02).level).toBeCloseTo(1.5);
    expect(turned(score.axis, 2, -0.04)).toEqual({ level: 1, beyond: 0 });
  });

  it('is told at the ends', () => {
    expect(turned(score.axis, 0.5, -2)).toEqual({ level: 0, beyond: -1.5 });
    expect(turned(score.axis, 2, 1)).toEqual({ level: 2, beyond: 1 });
  });
});
