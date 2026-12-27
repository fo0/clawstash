import { draw, lift, settle, type Eye } from './draw';
import { valuesAt, type Score, type Track } from './score';

/** What the engine moves, by the key of its track or by its own name (`data-t`). */
export type Elements = Map<string, HTMLElement | SVGElement>;

/** Per second: how fast a thing takes on its new values. Softens what flies past in a frame. */
const TAKE = 45;
/** What nobody sees any more: opacity, pixels, and shares of a size. */
const CLOSE = { opacity: 0.004, place: 0.1, size: 0.0008 };

/** Each value of a thing is a spring of its own (`spring.ts`). */
interface Moving {
  at: number[];
  speed: number[];
}

/**
 * Everything on the plane that is on its way: brings its values to those of the
 * score and writes them. A thing takes part as soon as it changes and until it
 * has arrived, so a frame costs what is seen to move and not what is there.
 */
export class Movers {
  private score: Score | null = null;
  private elements: Elements = new Map();
  /** The level that React has drawn. */
  private base = 0;
  /** By key: everything whose styles are not those of React. */
  private moving = new Map<string, Moving>();
  /** What is not yet where it belongs. */
  private readonly live = new Set<Track>();

  get isDone(): boolean {
    return this.live.size === 0;
  }

  /** After React has drawn: everything goes on from where it is, or from where `level` has it. */
  take(score: Score, base: number, elements: Elements, level: number, eye: Eye): void {
    const old = this.moving;
    Object.assign(this, { score, base, elements, moving: new Map() });
    this.live.clear();
    for (const track of score.tracks) {
      const moving = old.get(track.key) ?? restingAt(valuesAt(track, level));
      if (isClose(track, moving.at, track.keys[base]!)) {
        if (old.has(track.key)) this.release(track);
        continue;
      }
      this.moving.set(track.key, moving);
      this.live.add(track);
      this.write(track, moving.at, eye);
    }
  }

  /** All that changes between two levels takes part from here on. */
  touch(from: number, to: number): void {
    const [low, high] = [Math.floor(Math.min(from, to)), Math.ceil(Math.max(from, to))];
    for (let level = low; level < high; level++) {
      for (const track of this.score?.changes[level] ?? []) {
        this.live.add(track);
        if (this.moving.has(track.key)) continue;
        this.moving.set(track.key, restingAt(valuesAt(track, from)));
        const element = this.elements.get(track.key);
        if (element) lift(element, track.kind);
      }
    }
  }

  /** One frame nearer to the picture at `level`. */
  move(level: number, seconds: number, eye: Eye): void {
    const from = Math.floor(level);
    const changing = new Set(level === from ? [] : this.score?.changes[from]);
    const left = Math.exp(-TAKE * seconds);
    for (const track of this.live) {
      const { at, speed } = this.moving.get(track.key)!;
      const next = valuesAt(track, level);
      // Unseen it needs no way to where it shows up; a word goes with its other size.
      const isSeen = at[0]! > CLOSE.opacity || track.kind === 'name';
      const soon = at.map((value, i) => value + speed[i]! * seconds);
      const isThere = isClose(track, at, next) && isClose(track, soon, next);
      for (let i = 0; i < at.length; i++) {
        if (isThere || (!isSeen && i > 0)) {
          at[i] = next[i]!;
          speed[i] = 0;
          continue;
        }
        // As `follow` does, with the costly part of it only once.
        const off = at[i]! - next[i]!;
        const rate = speed[i]! + TAKE * off;
        at[i] = next[i]! + (off + rate * seconds) * left;
        speed[i] = (speed[i]! - TAKE * rate * seconds) * left;
      }
      this.write(track, at, eye);
      if (isThere && !changing.has(track)) this.live.delete(track);
    }
  }

  /** React has drawn just this: its styles alone from here on. */
  settle(): void {
    for (const track of this.score?.tracks ?? []) {
      if (this.moving.has(track.key)) this.release(track);
    }
    this.moving.clear();
    this.live.clear();
  }

  private write(track: Track, values: readonly number[], eye: Eye): void {
    const element = this.elements.get(track.key);
    if (element) draw(element, track.kind, values, track.home(this.base), eye);
  }

  private release(track: Track): void {
    const element = this.elements.get(track.key);
    if (element) settle(element, track.kind);
  }
}

const restingAt = (at: number[]): Moving => ({ at, speed: at.map(() => 0) });

function isClose({ kind }: Track, a: readonly number[], b: readonly number[]): boolean {
  // Where two unseen things stand makes no difference.
  if (a[0]! <= CLOSE.opacity && b[0]! <= CLOSE.opacity) return true;
  return a.every((value, i) => {
    const isSize = (kind === 'sign' && i === 5) || (kind === 'name' && i === 3);
    const most = i === 0 ? CLOSE.opacity : isSize ? CLOSE.size : CLOSE.place;
    return Math.abs(value - b[i]!) <= most;
  });
}
