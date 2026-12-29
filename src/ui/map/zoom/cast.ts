import { FOOT_LINE } from '../layout';
import type { FootItem } from '../footer';
import type { LeafItem, Look } from '../look';
import type { Placed, Plan } from '../plan';
import type { Measure } from '../words';
import { runsOf, type Run } from './runs';

/**
 * All that is drawn at any level, each thing once, and where it stands level by
 * level. A sign, a name on it or at the foot, a line: what stays from one level
 * to the next is the same element, so it can glide, and what does not can fade.
 * Pure.
 */

/** Numbers that say where a thing stands; which ones depends on the thing. */
export type Place = readonly number[];
export interface Piece<T = unknown> {
  key: string;
  what: T;
  /** By level; undefined where it is not shown. */
  places: (Place | undefined)[];
}
export type BodyLook = Pick<Look, 'values' | 'text'>;
export interface SignPiece extends Piece<Placed> {
  /** By level: the plan of the sign there. */
  placed: (Placed | undefined)[];
  /**
   * Places from the top left of the sign. While that is not there, its parts look
   * as they did or will. The last number of a name is the size of its letters.
   */
  names: Piece<Run>[];
  bodies: Piece<BodyLook>[];
  leaves: Piece<LeafItem>[];
}
export interface Cast {
  /** By level: undefined until its data is there. */
  plans: readonly (Plan | undefined)[];
  /** The places are x, y, width and height. */
  signs: SignPiece[];
  /** The places are both ends. */
  lines: Piece<{ a: string; b: string; weight: number }>[];
  foot: Piece<FootItem>[];
}

/** Space above the first line at the foot. */
const FOOT_TOP = 8;

/** Things by key, in the order in which they come. */
class Pieces<T> {
  private readonly found = new Map<string, Piece<T>>();
  constructor(private readonly levels: number) {}

  put(key: string, level: number, place: Place, what: T): Piece<T> {
    let piece = this.found.get(key);
    if (!piece) {
      piece = { key, what, places: Array.from({ length: this.levels }, () => undefined) };
      this.found.set(key, piece);
    }
    piece.places[level] = place;
    return piece;
  }
  all = () => [...this.found.values()];
}

/** A level where a thing is shown, and which way it goes from there: 1 to a shorter time. */
export interface Near {
  level: number;
  way: 1 | -1;
}

/** The level nearest to one where a thing is not shown, and on which side of it that lies. */
export function nearest({ places }: Piece, level: number): Near {
  for (let off = 1; off < places.length; off++) {
    if (places[level - off]) return { level: level - off, way: 1 };
    if (places[level + off]) return { level: level + off, way: -1 };
  }
  return { level, way: 1 };
}

/** One sign with its parts, from its plans by level. */
function signOf(key: string, placed: (Placed | undefined)[], plan: Plan, measure: Measure) {
  const { pad, small } = plan.frame;
  const [names, bodies, leaves] = [
    new Pieces<Run>(placed.length),
    new Pieces<BodyLook>(placed.length),
    new Pieces<LeafItem>(placed.length),
  ];
  const shown = placed.flatMap((it, level) => (it ? [{ ...it, level }] : []));
  const runs = runsOf(
    shown.map(({ look }) => look),
    measure,
  );
  shown.forEach(({ look, level }, at) => {
    for (const run of runs[at]!) {
      const { size, line } = run.lettering;
      const place = [pad.x + run.x, pad.y + run.line * line, size];
      names.put(`${key} name ${size} ${run.key}`, level, place, run);
    }
    if (look.values.length + look.text.length > 0) {
      const said = JSON.stringify([look.values, look.text]);
      bodies.put(`${key} body ${said}`, level, [pad.x, look.bodyTop], look);
    }
    look.leaves.forEach((row, at) => {
      for (const item of row) {
        const place = [look.leavesLeft + item.x, look.leavesTop + at * small.line];
        leaves.put(`${key} leaf ${item.key} ${item.text} ${!!item.hot}`, level, place, item);
      }
    });
  });
  const piece: SignPiece = {
    ...{ key, what: shown[0]!, placed },
    places: placed.map((it) => it && [it.box.x, it.box.y, it.box.w, it.box.h]),
    ...{ names: names.all(), bodies: bodies.all(), leaves: leaves.all() },
  };
  placed.forEach((it, level) => {
    if (it) return;
    const like = nearest(piece, level).level;
    for (const { places } of [piece.names, piece.bodies, piece.leaves].flat()) {
      places[level] = places[like];
    }
  });
  return piece;
}

export function castOf(plans: readonly (Plan | undefined)[], measure: Measure): Cast {
  const count = plans.length;
  const lines = new Pieces<Cast['lines'][number]['what']>(count);
  const foot = new Pieces<FootItem>(count);
  const signs = new Map<string, (Placed | undefined)[]>();
  plans.forEach((plan, level) => {
    if (!plan) return;
    for (const placed of plan.signs) {
      const { id } = placed.sign;
      const levels = signs.get(id) ?? Array.from({ length: count }, () => undefined);
      signs.set(id, levels);
      levels[level] = placed;
    }
    for (const { a, b, weight, from, to } of plan.paths) {
      // The stronger one comes first, and that may be the other one at the next level.
      const [p, q, key] = a < b ? [from, to, `${a} ${b}`] : [to, from, `${b} ${a}`];
      lines.put(key, level, [p.x, p.y, q.x, q.y], { a, b, weight });
    }
    plan.foot.forEach((row, at) => {
      for (const item of row) {
        // One that goes to another line fades there; a flight across the foot tells nothing.
        const key = `foot ${at} ${item.key} ${item.text} ${JSON.stringify(item.value ?? '')}`;
        foot.put(key, level, [plan.frame.edge + item.x, FOOT_TOP + at * FOOT_LINE], item);
      }
    });
  });
  const plan = plans.find(Boolean)!;
  return {
    plans,
    signs: [...signs].map(([key, placed]) => signOf(key, placed, plan, measure)),
    lines: lines.all(),
    foot: foot.all(),
  };
}

/**
 * Where a thing is drawn while the map rests at a level. One that is not shown
 * there waits, unseen, where it is shown first.
 */
export const homeOf = ({ places }: Piece, level: number): Place =>
  places[level] ?? places.find((place) => place)!;
