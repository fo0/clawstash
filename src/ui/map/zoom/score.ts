import {
  homeOf,
  nearest,
  type Cast,
  type Near,
  type Piece,
  type Place,
  type SignPiece,
} from './cast';
import type { Run } from './runs';
import { partOf } from './time';

/**
 * How everything moves between the levels: the picture as a function of one
 * number. Halfway between two levels it is halfway between two pictures, so the
 * hand on the wheel has it in its grip, and turning back runs the same way back.
 * Pure; the engine only asks for values and writes them.
 */

export type Kind = 'sign' | 'name' | 'part' | 'line' | 'fade';
/** Opacity first, then what `draw.ts` takes for the kind. */
export type Values = readonly number[];
/** The parts of the way in which a thing goes, comes and moves. */
interface Cue {
  out: [number, number];
  in: [number, number];
  move: [number, number];
}
export interface Track {
  key: string;
  kind: Kind;
  /** By level; empty where nothing is known yet. */
  keys: Values[];
  /**
   * By level where it is missing between two that have it: `auto` may push out what
   * the next time shows again. It went as `keys` say and comes as anything new does,
   * from here; the change between the two is not seen.
   */
  again: (Values | undefined)[];
  /** Where it is drawn at rest, by level. */
  home: (level: number) => Place;
  cue: Cue;
  /** For one way between two levels only. */
  cues?: (Partial<Cue> | undefined)[];
}
export interface Score {
  tracks: Track[];
  /** By level: what is different at the next one. */
  changes: Track[][];
  /**
   * Turns of the wheel up to each level. Where the picture stays the same they lie
   * closer together: nobody turns for nothing.
   */
  axis: number[];
  /** First and last level that can be shown. */
  known: [number, number];
  /** Stashes within the time, by level. */
  inside: (number | undefined)[];
}

/** What goes passes the viewer by getting this much larger; what comes begins as much smaller. */
export const DEPTH = 0.13;
/** So small that one turn leads past all of them and on to another picture. */
const SAME = 0.04;

const ALL: [number, number] = [0, 1];
const CUES = {
  // The old ones leave before the new ones come: they may share a cell.
  sign: { out: [0, 0.35], in: [0.55, 1], move: ALL },
  // The same words in two sizes lie on each other: never fewer than one of them.
  name: { out: [0.5, 0.8], in: [0.2, 0.5], move: ALL },
  body: { out: [0, 0.4], in: [0.5, 0.95], move: ALL },
  leaf: { out: [0, 0.35], in: [0.6, 1], move: [0.1, 0.9] },
  line: { out: [0, 0.3], in: [0.7, 1], move: ALL },
  foot: { out: [0, 0.35], in: [0.6, 1], move: [0.15, 0.85] },
} satisfies Record<string, Cue>;

const known = <T>(cast: Cast, at: (level: number) => T): (T | undefined)[] =>
  cast.plans.map((plan, level) => (plan ? at(level) : undefined));

function track(
  cast: Cast,
  piece: Piece,
  kind: Kind,
  cue: Cue,
  /** `near` is where it is shown, if it is not at that level. */
  at: (level: number, near: Near) => Values,
): Track {
  const { key, places } = piece;
  const keys = known(cast, (level) => at(level, nearest(piece, level)));
  const again = known(cast, (level) =>
    !places[level] && places[level - 1] && places[level + 1]
      ? at(level, { level: level + 1, way: -1 })
      : undefined,
  );
  return {
    ...{ key, kind, cue, again, home: (level) => homeOf(piece, level) },
    keys: keys.map((values) => values ?? []),
  };
}

/** Where it is not shown it stays, unseen, where it was. */
const plain = (piece: Piece) => (level: number, near: Near) => {
  const place = piece.places[level];
  return place ? [1, ...place] : [0, ...piece.places[near.level]!];
};

function tracksOfSign(cast: Cast, piece: SignPiece, now: number): Track[] {
  const sign = track(cast, piece, 'sign', CUES.sign, (level, near) => {
    const place = piece.places[level];
    if (place) return [1, ...place, 0];
    return [0, ...piece.places[near.level]!, near.way * DEPTH];
  });
  const { updated } = piece.what.sign;
  sign.cues = sign.keys.map((_, level) => {
    // It goes when the edge of the time passes it, the first ones first.
    if (!piece.places[level] || piece.places[level + 1]) return undefined;
    const start = partOf(level, updated, now) * 0.2;
    return { out: [start, start + 0.3] };
  });
  const part = (it: Piece, cue: Cue) => track(cast, it, 'part', cue, plain(it));
  const parts = [
    ...piece.names.map((name) =>
      track(cast, name, 'name', CUES.name, (level, near) => {
        // The same words in the size of this level: both sizes lie there.
        const like = (it: Piece<Run>) => it.what.key === name.what.key && it.places[level];
        const [x, y, size] =
          (name.places[level] ? name : piece.names.find(like))?.places[level] ??
          name.places[near.level]!;
        return [name.places[level] ? 1 : 0, x, y, size / name.what.lettering.size];
      }),
    ),
    ...piece.bodies.map((body) => part(body, CUES.body)),
    ...piece.leaves.map((leaf) => part(leaf, CUES.leaf)),
  ];
  // Where the sign is missing they stay as it had them. When it comes again, it comes
  // with those of the next level from the start.
  for (const { again, keys } of parts) {
    sign.again.forEach((comes, level) => comes && (again[level] = keys[level + 1]));
  }
  return [sign, ...parts];
}

const differ = (a: Values, b: Values) => a.some((value, i) => value !== b[i]);

/** `inside` by level, as the server counts them. */
export function scoreOf(cast: Cast, inside: Score['inside'], now: number): Score {
  const { plans } = cast;
  const isKnown = plans.map((plan) => plan !== undefined);
  const fade = (key: string, is: (level: number) => boolean): Track => ({
    ...{ key, kind: 'fade', cue: CUES.body, again: [], home: () => [] },
    keys: known(cast, (level) => [is(level) ? 1 : 0]).map((values) => values ?? []),
  });
  const signs = cast.signs.map((piece) => tracksOfSign(cast, piece, now));
  const others = [
    ...cast.lines.map((line) => track(cast, line, 'line', CUES.line, plain(line))),
    ...cast.foot.map((item) => track(cast, item, 'part', CUES.foot, plain(item))),
    fade('foot', (level) => plans[level]!.foot.length > 0),
    fade('calm', (level) => plans[level]!.keys.length === 0),
  ];
  const tracks = [...signs.flat(), ...others];
  const changes = plans.slice(1).map((_, level) => {
    if (!isKnown[level] || !isKnown[level + 1]) return [];
    return tracks.filter(({ keys }) => differ(keys[level], keys[level + 1]));
  });

  /** Whether anything that can be seen is different: a sign that is not there has parts too. */
  const isSeen = (level: number) => {
    const sees = ({ keys }: Track) =>
      (keys[level][0] > 0 || keys[level + 1][0] > 0) && differ(keys[level], keys[level + 1]);
    const here = (keys: Values[]) => keys[level][0] > 0 || keys[level + 1][0] > 0;
    return others.some(sees) || signs.some((own) => here(own[0].keys) && own.some(sees));
  };
  const axis = [0];
  for (let level = 0; level < plans.length - 1; level++) {
    const same = isKnown[level] && isKnown[level + 1] && !isSeen(level);
    axis.push(axis[level] + (same ? SAME : 1));
  }
  return {
    ...{ tracks, changes, axis, inside },
    known: [isKnown.indexOf(true), isKnown.lastIndexOf(true)],
  };
}

const ramp = (part: number, [from, to]: [number, number]) =>
  Math.min(1, Math.max(0, (part - from) / (to - from)));

/** The values of a track at a level, which may lie between two of them. */
export function valuesAt({ kind, keys, again, cue, cues }: Track, level: number): number[] {
  const from = Math.min(keys.length - 1, Math.floor(level));
  const part = level - from;
  if (part === 0) return [...keys[from]];
  const a = again[from] ?? keys[from];
  const b = keys[from + 1];
  const { out, in: come, move } = { ...cue, ...cues?.[from] };
  const goes = a[0] > b[0];
  const opacity = a[0] + (b[0] - a[0]) * ramp(part, goes ? out : come);
  // What goes moves while it fades, and so does what comes. Two sizes of a word stay together.
  const flies = a[0] !== b[0] && kind !== 'name';
  const moved = ramp(part, !flies ? move : goes ? [out[0], out[1] + 0.1] : [come[0] - 0.1, 1]);
  return a.map((value, i) => {
    if (i === 0) return opacity;
    if (kind !== 'name' || i > 2) return value + (b[i] - value) * moved;
    // A word that takes another line moves along the lower one, clear of the words above:
    // down first and then aside, or aside first and then up.
    const isFirst = (i === 2) === b[2] >= a[2];
    return value + (b[i] - value) * ramp(part, isFirst ? [0, 0.6] : [0.4, 1]);
  });
}

/** The level that many turns of the wheel further, and how many turns lead beyond the last one. */
export function turned(
  axis: readonly number[],
  level: number,
  turns: number,
): { level: number; beyond: number } {
  const last = axis.length - 1;
  const at = Math.min(last - 1, Math.floor(level));
  const place = axis[at] + (level - at) * (axis[at + 1] - axis[at]) + turns;
  if (place <= 0) return { level: 0, beyond: place };
  if (place >= axis[last]) return { level: last, beyond: place - axis[last] };
  const next = axis.findIndex((it) => it > place);
  const part = (place - axis[next - 1]) / (axis[next] - axis[next - 1]);
  return { level: next - 1 + part, beyond: 0 };
}
