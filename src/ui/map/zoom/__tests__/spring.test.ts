import { describe, expect, it } from 'vitest';
import { follow, kick, springAt } from '../spring';

/** Where a spring is after `seconds` in steps of `step`, and all places on the way. */
function run(step: number, seconds: number, spring = springAt(0), aim = 1) {
  const way: number[] = [];
  for (let n = Math.round(seconds / step); n > 0; n--) {
    follow(spring, aim, 13, step);
    way.push(spring.at);
  }
  return { spring, way };
}

describe('a spring', () => {
  it('comes to its aim without swinging over', () => {
    const { spring, way } = run(1 / 60, 1);
    expect(way.every((at, n) => at > (way[n - 1] ?? 0) && at <= 1)).toBe(true);
    expect(spring.at).toBeCloseTo(1, 3);
    expect(spring.speed).toBeCloseTo(0, 1);
  });

  it('is at the same place at every frame rate', () => {
    const [slow, fast] = [run(1 / 30, 0.2), run(1 / 240, 0.2)];
    expect(slow.spring.at).toBeCloseTo(fast.spring.at, 10);
    expect(slow.spring.speed).toBeCloseTo(fast.spring.speed, 10);
  });

  it('moves in the first frame after a push, and still not over the aim', () => {
    const pushed = springAt(0);
    kick(pushed, 1, 13);
    follow(pushed, 1, 13, 1 / 60);
    expect(pushed.at).toBeGreaterThan(0.08);
    expect(Math.max(...run(1 / 60, 1, pushed).way)).toBeLessThanOrEqual(1);
  });

  it('turns round in the middle without a jump', () => {
    const { spring } = run(1 / 60, 0.1);
    const { at, speed } = spring;
    follow(spring, 0, 13, 1 / 60);
    // It goes on a little before it comes back.
    expect(spring.at).toBeGreaterThan(at);
    expect(spring.speed).toBeLessThan(speed);
    expect(run(1 / 60, 1, spring, 0).spring.at).toBeCloseTo(0, 3);
  });
});
