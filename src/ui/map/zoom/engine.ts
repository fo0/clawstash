import { count } from '../../shared/count';
import type { Eye } from './draw';
import { Movers, type Elements } from './movers';
import { turned, type Score } from './score';
import { follow, kick, springAt, type Spring } from './spring';
import { LAST, timeAt } from './time';

/**
 * Moves the map through time. The hand moves an aim, a spring follows it, and
 * from the place of the spring everything on the map gets its values, frame by
 * frame, written straight to the elements. React draws the picture at rest and
 * hears of the way only when it is over; nothing runs while nothing moves.
 *
 * Nothing is ever queued: another aim in the middle only changes where the
 * spring goes, and of a fast turn over many levels only what is there in a frame
 * is drawn.
 */

/** Per second: how hard the picture is drawn to where the hand is. */
const PULL = 13;
/** Over many levels it takes a little longer, by this share for each of them. */
const FAR = 0.035;
/** How much the whole picture gives way to the hand, and how hard that springs back. */
const LEAN = 0.034;
const LEAN_PULL = 15;
/** So many levels away from the hand it gives way by about two thirds of that. */
const LEAN_LEVELS = 1.4;
/** So long after the last turn the wheel is at rest, and the picture goes to a whole level. */
const QUIET_MS = 130;
/** From this part of the way on it goes on in the direction of the hand. */
const ON_FROM = 0.3;
/** The first frame comes with the event that started it: it moves by a whole one. */
const FRAME_S = 1 / 60;
/** After a longer pause (a hidden tab) it goes on from where it was. */
const LONGEST_S = 0.05;
/** So near to its aim a spring has arrived: in levels, and levels per second. */
const THERE = { off: 0.004, speed: 0.1 };
const LEAN_THERE = { off: 0.0001, speed: 0.002 };

export interface Clock {
  now: () => number;
  request: (frame: (now: number) => void) => number;
  cancel: (id: number) => void;
}
export interface Hooks {
  /** The picture begins to change. */
  onStart: () => void;
  /** The hand rests: the level it chose. */
  onChosen: (level: number) => void;
  /** It stands: at a level that React has to draw, if it has not yet. */
  onRest: (level: number) => void;
  /** The reader wants no motion. */
  isStill: () => boolean;
}

const browser: Clock = {
  now: () => performance.now(),
  request: (frame) => requestAnimationFrame(frame),
  cancel: (id) => cancelAnimationFrame(id),
};

export class Engine {
  private score: Score | null = null;
  private elements: Elements = new Map();
  /** The level that React has drawn. */
  private base = 0;
  private readonly movers = new Movers();

  private aim = 0;
  /** Turns beyond the first or last level: nothing is there, the picture only gives way. */
  private beyond = 0;
  /** Follows the hand; the time in the control. */
  private readonly hand = springAt(0);
  /** The same, as far as there is a picture. */
  private readonly seat = springAt(0);
  private readonly lean = springAt(0);
  private eye: Eye = { x: 0, y: 0 };

  private frame = 0;
  private last: number | null = null;
  private turnedAt: number | null = null;
  /** Fingers are on the map. */
  private isHeld = false;
  /** Parts of a turn that they have not made whole yet, where there is no motion to show them. */
  private due = 0;
  /** 1 to a shorter time, -1 to a longer one. */
  private way = 1;

  constructor(
    private readonly hooks: Hooks,
    private readonly clock: Clock = browser,
  ) {}

  get isMoving(): boolean {
    return this.frame !== 0;
  }

  /**
   * After each drawing of React: what there is to show and at which level it is
   * drawn. In the middle of a move everything goes on from where it is.
   */
  seatAt(score: Score, base: number, elements: Elements): void {
    if (!this.score) this.aim = this.hand.at = this.seat.at = base;
    Object.assign(this, { score, base, elements });
    this.movers.take(score, base, elements, this.within(this.seat.at), this.eye);
    if (this.aim !== base || !this.movers.isDone) this.wake();
    else if (!this.isMoving) this.finish();
  }

  /** The wheel: `turns` above 0 lead to a longer time. */
  turn(turns: number, eye: Eye): void {
    if (this.isHeld && this.hooks.isStill()) {
      this.due += turns;
      turns = Math.trunc(this.due);
      this.due -= turns;
    }
    if (!this.score || turns === 0) return;
    const now = this.clock.now();
    // Without motion no frame says that the last turn is over: what it had left is no part of this one.
    if (this.isOver(now)) this.aim = Math.round(this.aim);
    this.turnedAt = now;
    this.way = turns > 0 ? -1 : 1;
    if (!this.isMoving) this.eye = eye;
    const { level, beyond } = turned(this.score.axis, this.aim, -turns);
    this.beyond = beyond && this.beyond + beyond;
    this.aimAt(level);
    if (this.hooks.isStill()) {
      const near = Math.round(level);
      if (near !== this.base) this.hooks.onChosen(near);
    } else this.wake();
  }

  /** Two fingers lie on the map: however still they are, it stays between two levels. */
  hold(): void {
    this.isHeld = true;
    this.due = 0;
  }

  /** They are gone, and no other turn will come: to the level that is nearest, at once. */
  letGo(): void {
    this.isHeld = false;
    if (this.turnedAt !== null) this.choose(Math.round(this.aim));
  }

  /** A button, a key, the menu: straight to a level. */
  goTo(level: number, eye: Eye): void {
    this.turnedAt = null;
    this.beyond = 0;
    if (!this.isMoving) this.eye = eye;
    this.aimAt(level);
    // Back to what React has drawn there is a way too, if the picture leans to a level yet to come.
    if (this.aim !== this.base || this.hand.at !== this.aim) this.wake();
    // React has just written the time where it ends.
    if (this.isMoving) this.say();
  }

  stop(): void {
    this.clock.cancel(this.frame);
    this.frame = 0;
  }

  private isOver(now: number): boolean {
    return !this.isHeld && this.turnedAt !== null && now - this.turnedAt > QUIET_MS;
  }

  private aimAt(aim: number): void {
    const by = aim - this.aim;
    this.aim = aim;
    if (this.hooks.isStill()) return;
    kick(this.hand, by, this.pull());
    kick(this.seat, this.within(aim) - this.within(aim - by), this.pull());
  }

  /** The wheel rests: on to a whole level, in the direction of the hand if it went some way. */
  private aimed(): number {
    const { aim, way } = this;
    const back = way > 0 ? Math.floor(aim) : Math.ceil(aim);
    return Math.abs(aim - back) < ON_FROM ? back : back + way;
  }

  private choose(level: number): void {
    this.turnedAt = null;
    this.beyond = 0;
    this.aim = Math.max(0, Math.min(LAST, level));
    this.hooks.onChosen(this.aim);
  }

  private wake(): void {
    if (this.isMoving) return;
    if (this.hooks.isStill()) {
      // What is left of a turn is no level. The next picture at once, as soon as it is there.
      this.aim = Math.round(this.aim);
      if (this.within(this.aim) !== this.aim) return;
      this.hooks.onStart();
      this.finish();
      return;
    }
    this.last = null;
    this.frame = this.clock.request(this.tick);
    this.hooks.onStart();
  }

  private readonly tick = (now: number): void => {
    this.frame = 0;
    if (!this.score) return;
    const { hand, seat, lean, movers } = this;
    const seconds =
      this.last === null ? FRAME_S : Math.min(LONGEST_S, Math.max(0, now - this.last) / 1000);
    this.last = now;
    if (this.isOver(this.clock.now())) this.choose(this.aimed());

    const from = seat.at;
    const pull = this.pull();
    const end = this.within(this.aim);
    follow(hand, this.aim, pull, seconds);
    follow(seat, end, pull, seconds);
    seat.at = this.within(seat.at);
    const away = (this.aim + this.beyond - seat.at) / LEAN_LEVELS;
    follow(lean, LEAN * Math.tanh(away), LEAN_PULL, seconds);
    const isThere = [arrive(hand, this.aim, THERE), arrive(seat, end, THERE)].every(Boolean);
    movers.touch(from, seat.at);
    movers.move(seat.at, seconds, this.eye);
    this.say();
    this.tilt();

    // Without the picture it waits, held a little by the hand, for `seatAt`.
    const waits = end !== this.aim;
    const leans = waits ? Math.abs(lean.speed) > LEAN_THERE.speed : !arrive(lean, 0, LEAN_THERE);
    if (!isThere || leans || !movers.isDone || this.turnedAt !== null) {
      this.frame = this.clock.request(this.tick);
    } else if (!waits) this.finish();
  };

  private pull(): number {
    return PULL / (1 + FAR * Math.max(0, Math.abs(this.aim - this.seat.at) - 2));
  }

  private within(level: number): number {
    const [first, last] = this.score?.known ?? [level, level];
    return Math.max(first, Math.min(last, level));
  }

  /** The time, and how many stashes are in it. */
  private say(): void {
    this.text('time', timeAt(this.hand.at));
    const { inside } = this.score!;
    const level = Math.floor(this.seat.at);
    const [a, b = a] = [inside[level], inside[level + 1]];
    if (a === undefined || b === undefined) return;
    this.text('inside', count(Math.round(a + (b - a) * (this.seat.at - level))));
  }

  private text(key: string, text: string): void {
    const element = this.elements.get(key);
    if (element && element.textContent !== text) element.textContent = text;
  }

  /** The whole picture around the eye, closer in larger. */
  private tilt(): void {
    const stage = this.elements.get('stage');
    if (!stage) return;
    const scale = 1 + this.lean.at;
    const [x, y] = [this.eye.x * (1 - scale), this.eye.y * (1 - scale)];
    stage.style.willChange = 'transform';
    stage.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${scale.toFixed(5)})`;
  }

  private finish(): void {
    const { aim, base } = this;
    this.stop();
    Object.assign(this.hand, springAt(aim));
    Object.assign(this.seat, springAt(aim));
    Object.assign(this.lean, springAt(0));
    this.say();
    const stage = this.elements.get('stage');
    if (stage) stage.style.transform = stage.style.willChange = '';
    if (aim === base) this.movers.settle();
    this.hooks.onRest(aim);
  }
}

/** The rest of the way is too short to be seen. */
function arrive(spring: Spring, aim: number, there: typeof THERE): boolean {
  const isThere = Math.abs(spring.at - aim) < there.off && Math.abs(spring.speed) < there.speed;
  if (isThere) Object.assign(spring, springAt(aim));
  return isThere;
}
