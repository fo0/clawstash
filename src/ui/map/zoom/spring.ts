/**
 * A value that follows another one like a critically damped spring: as fast as
 * can be without swinging over. It may be given another aim at any moment and
 * goes on from the place and speed it has. The same for every frame rate, as the
 * step is the exact solution and not a sum of small ones.
 */
export interface Spring {
  at: number;
  /** Per second. */
  speed: number;
}

export const springAt = (at: number): Spring => ({ at, speed: 0 });

/** `pull` per second: after 5 / `pull` seconds about 96 % of the way are done. */
export function follow(spring: Spring, aim: number, pull: number, seconds: number): void {
  const off = spring.at - aim;
  const rate = spring.speed + pull * off;
  const left = Math.exp(-pull * seconds);
  spring.at = aim + (off + rate * seconds) * left;
  spring.speed = (spring.speed - pull * rate * seconds) * left;
}

/**
 * A push by `by`: half of the speed that would carry it there without a start
 * from rest. So it moves in the very next frame, and still starts softly.
 */
export function kick(spring: Spring, by: number, pull: number): void {
  spring.speed += (by * pull) / 2;
}
