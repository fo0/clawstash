// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { measure, overview } from '../../__tests__/sample';
import { frameOf } from '../../layout';
import { mapData } from '../../model';
import { planOf, type Plan } from '../../plan';
import { SPANS } from '../../span';
import { castOf, type Cast } from '../cast';
import { Engine } from '../engine';
import { scoreOf } from '../score';

const FRAME_MS = 1000 / 60;
const EYE = { x: 700, y: 300 };
const NOW = Date.parse('2026-12-20T10:00:00.000Z');
const frame = frameOf(1440, 656)!;

/** One sign fewer from level to level. */
const all = overview().mains;
const plans = SPANS.map((_, level) =>
  planOf(
    mapData(
      overview({
        ...{ mains: all.slice(0, 20 - level), changed: [], lines: [] },
        loose: { items: [], more: 0 },
      }),
    ),
    frame,
    measure,
  ),
);
const cast = castOf(plans, measure);

/** The elements as React has them, by what the engine looks for. */
function elementsOf({ signs, foot }: Cast): Map<string, HTMLElement> {
  const keys = [
    ...signs.flatMap(({ key, names, bodies, leaves }) => [
      ...[key, ...[...names, ...bodies, ...leaves].map((it) => it.key)],
    ]),
    ...foot.map(({ key }) => key),
    ...['stage', 'foot', 'calm', 'time', 'inside'],
  ];
  const element = () => {
    const it = document.createElement('div');
    it.append(document.createElement('span'));
    return it;
  };
  return new Map(keys.map((key) => [key, element()]));
}

let now: number;
let frames: ((now: number) => void)[];
let elements: Map<string, HTMLElement>;
let still: boolean;
let score: ReturnType<typeof scoreOf>;
const hooks = {
  onStart: vi.fn(),
  onChosen: vi.fn(),
  onRest: vi.fn(),
  isStill: () => still,
};
let engine: Engine;

const seat = (level: number, known: readonly (Plan | undefined)[] = plans) => {
  const cast = castOf(known, measure);
  score = scoreOf(
    cast,
    known.map((plan) => plan?.signs.length),
    NOW,
  );
  engine.seatAt(score, level, elements);
};
/** Runs frames, at most so many; how many it were. */
function run(most = 500): number {
  let count = 0;
  for (; count < most && frames.length > 0; count++) {
    now += FRAME_MS;
    frames.splice(0).forEach((it) => it(now));
  }
  return count;
}
const text = (key: string) => elements.get(key)!.textContent;
const styleOf = (key: string) => elements.get(key)!.style;
const styled = () => [...elements.values()].filter((it) => it.style.cssText !== '');

beforeEach(() => {
  now = 1000;
  frames = [];
  still = false;
  elements = elementsOf(cast);
  vi.clearAllMocks();
  engine = new Engine(hooks, {
    now: () => now,
    request: (it) => frames.push(it),
    cancel: () => void (frames = []),
  });
  seat(0);
});

describe('the engine', () => {
  it('does nothing while nothing moves', () => {
    expect(frames).toHaveLength(0);
    expect(engine.isMoving).toBe(false);
    expect(styled()).toEqual([]);
  });

  it('answers the wheel in the next frame, around the pointer', () => {
    engine.turn(-1, EYE);
    expect(hooks.onStart).toHaveBeenCalledTimes(1);
    run(1);
    expect(styleOf('stage').transform).toMatch(/^translate\(-.*scale\(1\.00/);
    expect(styleOf('m19').opacity).not.toBe('');
    run(3);
    expect(Number(styleOf('m19').opacity)).toBeLessThan(1);
    expect(styleOf('m19').willChange).toBe('transform, opacity');
    // What stays is not touched.
    expect(styleOf('m3').cssText).toBe('');
  });

  it('stands at the next level after one turn, and leaves nothing behind', () => {
    engine.turn(-1, EYE);
    expect(run()).toBeLessThan(60);
    expect(hooks.onChosen.mock.calls).toEqual([[1]]);
    expect(hooks.onRest).toHaveBeenLastCalledWith(1);
    expect([text('time'), text('inside')]).toEqual(['2 years', '19']);
    // React draws it: nothing but its own styles is left.
    seat(1);
    expect(styled()).toEqual([]);
    expect(frames).toHaveLength(0);
  });

  it('goes to a whole level when the hand stops between two', () => {
    engine.turn(-0.2, EYE);
    run();
    expect(hooks.onChosen).toHaveBeenLastCalledWith(0);
    engine.turn(-0.4, EYE);
    run();
    expect(hooks.onChosen).toHaveBeenLastCalledWith(1);
  });

  it('stays between two levels as long as fingers lie on it, and goes to the nearest one then', () => {
    engine.hold();
    engine.turn(-0.6, EYE);
    run(100);
    expect(hooks.onChosen).not.toHaveBeenCalled();
    expect(engine.isMoving).toBe(true);
    expect(Number(styleOf('m19').opacity)).toBeLessThan(1);
    // The hand trembles as it leaves: that is no way back.
    engine.turn(0.05, EYE);
    engine.letGo();
    expect(hooks.onChosen.mock.calls).toEqual([[1]]);
    expect(run()).toBeLessThan(60);
    expect(hooks.onRest).toHaveBeenLastCalledWith(1);
    seat(1);
    expect(styled()).toEqual([]);
    // Fingers that did nothing choose nothing.
    engine.hold();
    engine.letGo();
    expect(hooks.onChosen).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(0);
  });

  it('runs through many levels as one move', () => {
    const last = SPANS.length - 1;
    const seen: number[] = [];
    for (let n = 0; n < last; n++) {
      engine.turn(-1, EYE);
      run(1);
      seen.push(Number(text('inside')));
    }
    expect(seen.every((it, n) => n === 0 || it <= seen[n - 1]!)).toBe(true);
    expect(run()).toBeLessThan(90);
    expect(hooks.onStart).toHaveBeenCalledTimes(1);
    expect(hooks.onChosen.mock.calls).toEqual([[last]]);
    expect(hooks.onRest.mock.calls.slice(1)).toEqual([[last]]);
    expect(text('time')).toBe('1 day');
  });

  it('turns round in the middle and comes back to where it was', () => {
    engine.turn(-1, EYE);
    run(6);
    const [going] = [Number(styleOf('m19').opacity)];
    engine.turn(1, EYE);
    run(1);
    // No jump, whichever way it goes from here.
    expect(Math.abs(Number(styleOf('m19').opacity) - going)).toBeLessThan(0.25);
    run();
    expect(hooks.onRest).toHaveBeenLastCalledWith(0);
    expect(styled()).toEqual([]);
  });

  it('never moves anything by much more than its share in one frame', () => {
    const before = new Map<string, number>();
    for (let n = 0; n < 200; n++) {
      if (n < 60 && n % 4 === 0) engine.turn(n < 30 ? -1 : 1, EYE);
      run(1);
      for (const { key } of cast.signs) {
        const { opacity, visibility } = styleOf(key);
        const now = visibility === 'hidden' ? 0 : Number(opacity || 1);
        expect(Math.abs(now - (before.get(key) ?? 1))).toBeLessThan(0.35);
        before.set(key, now);
      }
    }
  });

  it('goes straight to a level that is asked for', () => {
    engine.goTo(5, EYE);
    run();
    expect(hooks.onChosen).not.toHaveBeenCalled();
    expect(hooks.onRest).toHaveBeenLastCalledWith(5);
    expect(text('time')).toBe('120 days');
  });

  it('gives way at the end and springs back', () => {
    engine.turn(1, EYE);
    run(5);
    expect(styleOf('stage').transform).toMatch(/scale\(0\.99/);
    run();
    expect(styled()).toEqual([]);
    expect(text('time')).toBe('All');
  });

  it('waits for a picture that is not there yet, held by the hand', () => {
    const onlyFirst = plans.map((plan, level) => (level === 0 ? plan : undefined));
    seat(0, onlyFirst);
    hooks.onRest.mockClear();
    engine.turn(-1, EYE);
    engine.turn(-1, EYE);
    expect(run()).toBeLessThan(100);
    expect(frames).toHaveLength(0);
    expect(styleOf('stage').transform).toMatch(/scale\(1\.03/);
    expect(text('time')).toBe('Auto');
    expect(hooks.onRest).not.toHaveBeenCalled();
    seat(0);
    run();
    expect(hooks.onRest).toHaveBeenLastCalledWith(2);
  });

  it('goes on from where it is when React draws in the middle', () => {
    engine.turn(-1, EYE);
    run(6);
    const { opacity, transform } = styleOf('m19');
    seat(0);
    expect(styleOf('m19')).toMatchObject({ opacity, transform });
    run();
    expect(hooks.onRest).toHaveBeenLastCalledWith(1);
  });

  it('shows the next picture at once to who wants no motion', () => {
    still = true;
    engine.turn(-0.4, EYE);
    expect(hooks.onChosen).not.toHaveBeenCalled();
    engine.turn(-0.4, EYE);
    expect(hooks.onChosen.mock.calls).toEqual([[1]]);
    engine.goTo(1, EYE);
    expect(hooks.onRest).toHaveBeenLastCalledWith(1);
    expect(frames).toHaveLength(0);
    seat(1);
    expect(styled()).toEqual([]);
    // What is left of a turn does not count for the next one.
    engine.turn(-0.4, EYE);
    now += 1000;
    engine.turn(-0.4, EYE);
    expect(hooks.onChosen).toHaveBeenCalledTimes(1);
  });

  it('adds up what fingers do however slowly, without motion too', () => {
    still = true;
    engine.hold();
    const move = (turns: number) => {
      engine.turn(turns, EYE);
      now += 1000;
    };
    move(-0.6);
    expect(hooks.onChosen).not.toHaveBeenCalled();
    move(-0.6);
    expect(hooks.onChosen.mock.calls).toEqual([[1]]);
    // React draws it and says so: that takes nothing from the way of the fingers.
    engine.goTo(1, EYE);
    seat(1);
    move(-0.6);
    expect(hooks.onChosen).toHaveBeenCalledTimes(1);
    move(-0.3);
    expect(hooks.onChosen).toHaveBeenLastCalledWith(2);
    engine.goTo(2, EYE);
    seat(2);
    engine.letGo();
    expect(hooks.onChosen).toHaveBeenLastCalledWith(2);
    expect([frames.length, styled()]).toEqual([0, []]);
  });

  it('rests at a whole level when a small turn is all there was and the picture is drawn anew', () => {
    still = true;
    engine.goTo(5, EYE);
    seat(5);
    engine.turn(-0.3, EYE);
    seat(5);
    expect(hooks.onRest.mock.calls.flat().every(Number.isInteger)).toBe(true);
    expect(hooks.onRest).toHaveBeenLastCalledWith(5);
    expect(styled()).toEqual([]);
  });

  it('comes back from the way to a level that is not there yet', () => {
    seat(
      0,
      plans.map((plan, level) => (level === 0 ? plan : undefined)),
    );
    engine.goTo(1, EYE);
    run();
    expect(elements.get('stage')!.style.transform).not.toBe('');
    engine.goTo(0, EYE);
    run();
    expect(hooks.onRest).toHaveBeenLastCalledWith(0);
    expect(elements.get('stage')!.style.transform).toBe('');
    expect(styled()).toEqual([]);
  });

  it('stops with the map', () => {
    engine.turn(-1, EYE);
    run(2);
    engine.stop();
    expect(engine.isMoving).toBe(false);
    expect(run()).toBe(0);
  });
});
