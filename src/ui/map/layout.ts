import type { MapLine } from '../../knowledge-types';
import type { Type } from './words';

/**
 * Where everything on the map stands. Pure, and made of the size of the window
 * only. The server lays the signs out in 5 columns of 4, every second column half
 * a row lower (`rules/placement.ts`); a window too narrow for that has the same
 * cells in 2 columns of 10. What a stash says never changes the place of a sign,
 * neither its own nor another one's.
 */
export const COLUMNS = 5;
export const FOOT_LINE = 20;
/** From here on there is room for five columns with all that a sign can say. */
const LEAST_WIDTH = 1000;
/** Below this the row above the map is made for a finger (`bar.css`). */
const PHONE = 700;
/** The row above the plane, as high as it mostly is; `useRoom.ts` measures it. */
export const barOf = (width: number) => (width < PHONE ? 52 : 40);
/** From one sign to the next one below: less than this is no room for the names on a sign. */
const CLOSE = 76;
/** And less than this no room for how it stands below its name. */
const SAYS = 47;
/** Height of a line, in letters. */
const NAME_LINE = 1.1;
/** No name is smaller than this. */
const LEAST_NAME = 14.5;
/** About what the names of a middle-sized store need in one line. */
const FOOT_WIDTH = 5200;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface Lettering extends Type {
  line: number;
}
export interface NameLettering extends Lettering {
  /** The most lines a name may take. */
  most: number;
}
export interface Frame {
  width: number;
  height: number;
  /** How many columns the cells stand in: 5, or 2 on a narrow window. */
  columns: number;
  /** Left and right of everything. */
  edge: number;
  /** Height above the names at the foot. */
  plane: number;
  /** From one sign to the next one below it. */
  step: number;
  lane: number;
  /** A sign has room for its name and how it stands, not for the names on it. */
  isClose: boolean;
  /** The most a sign may measure. */
  most: { w: number; h: number };
  /** 1 on a window of about 1600 x 900. */
  scale: number;
  names: Record<1 | 2 | 3, NameLettering>;
  body: Lettering;
  small: Lettering;
  pad: { x: number; y: number };
  foot: { y: number; h: number; rows: number; type: Type };
}

const between = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));

/** One way to spread the 20 cells over a window. */
interface Grid {
  columns: number;
  /** Steps from the top to the bottom, with the half one of the lower columns. */
  steps: number;
  /** Below this it has no room. */
  least: { width: number; step: number };
  lane: (width: number) => number;
  /** Between a sign and the one below it, at least. */
  gap: (step: number) => number;
  /** Where the letters have their full size. */
  full: { step: number; column: number };
  /** The least size of a name, by the size of its sign. */
  names: [number, number, number];
  pad: number;
}
const WIDE: Grid = {
  ...{ columns: COLUMNS, steps: 4.5, least: { width: LEAST_WIDTH, step: 58 } },
  lane: (width) => between(38, width * 0.031, 84),
  gap: (step) => Math.max(18, step * 0.15),
  ...{ full: { step: 144, column: 268 }, names: [15.5, 15.5, 15.5], pad: 6 },
};
/** A phone, a tablet held upright, half a window. */
const TALL: Grid = {
  ...{ columns: 2, steps: 10, least: { width: 280, step: 32 } },
  lane: (width) => between(20, width * 0.07, 90),
  gap: (step) => between(4, step * 0.2 - 5, 18),
  ...{ full: { step: 112, column: 300 }, names: [15, 15.5, 16.5], pad: 2 },
};
/** A phone held sideways, a low window: 10 signs below each other would only have their names. */
const LOW: Grid = {
  ...{ columns: COLUMNS, steps: 4.5, least: { width: 640, step: 40 } },
  lane: (width) => between(12, width * 0.02, 38),
  gap: (step) => between(4, step * 0.2 - 5, 18),
  ...{ full: { step: 144, column: 268 }, names: [15, 15, 15], pad: 2 },
};

/** Null where no grid finds room; then the list is shown. */
export function frameOf(width: number, height: number): Frame | null {
  if (width >= LEAST_WIDTH) return fit(WIDE, width, height);
  const tall = fit(TALL, width, height);
  if (tall && tall.step >= SAYS) return tall;
  return fit(LOW, width, height) ?? tall;
}

function fit(grid: Grid, width: number, height: number): Frame | null {
  const { columns, steps, least, full } = grid;
  if (width < least.width) return null;
  const edge = width < PHONE ? 10 : 16;
  const room = width - edge * 2;
  const rows = Math.min(
    ...(grid === WIDE
      ? [height >= 620 ? 4 : height >= 530 ? 3 : height >= 430 ? 2 : 1]
      : [width >= PHONE && height >= 800 ? 2 : 1]),
    Math.ceil(FOOT_WIDTH / room),
  );
  const foot = rows * FOOT_LINE + 15;
  const plane = height - foot - 6;
  const step = plane / steps;
  if (step < least.step) return null;
  // The outer columns stand at the edges, so all lanes are equally wide.
  const lane = grid.lane(width);
  const column = Math.floor((room - lane * (columns - 1)) / columns);
  const scale = between(0.62, Math.min(step / full.step, column / full.column), 1.42);
  const isClose = grid !== WIDE && step < CLOSE;
  const most = { w: column, h: Math.floor(step - grid.gap(step)) };
  const pad = {
    x: Math.round(Math.max(9, 12 * scale)),
    y: Math.round(Math.max(grid.pad, isClose ? step * 0.055 : 8 * scale)),
  };
  const name = (size: 1 | 2 | 3, own: number, weight: number, tight: number): NameLettering => {
    const letters = (px: number, most: number) => ({
      ...{ size: px, weight, tight, line: px * NAME_LINE, most },
    });
    const least = grid.names[size - 1]!;
    if (!isClose) return letters(Math.max(least, own * scale), 2);
    // A name in two lines says more than one that is cut, so it gives way a little.
    const px = Math.min(least, (most.h - pad.y * 2 - 1) / (2 * NAME_LINE));
    return px < LEAST_NAME ? letters(least, 1) : letters(px, 2);
  };
  const body = between(13, 13.5 * scale, 16.5);
  const small = between(12, 12 * scale, 14);
  return {
    ...{ width, height, columns, edge, plane, step, lane, isClose, most, scale, pad },
    names: {
      3: name(3, 25, 800, -0.03),
      2: name(2, 20, 800, -0.03),
      1: name(1, 17, 700, -0.022),
    },
    body: { size: body, weight: 400, line: Math.round(body * (isClose ? 1.24 : 1.36)) },
    small: { size: small, weight: 400, line: Math.round(small * 1.4) },
    foot: {
      y: height - foot,
      h: foot,
      rows,
      type: { size: width >= 1600 ? 13 : 12.5, weight: 400 },
    },
  };
}

/**
 * The box of a sign: outer columns keep their edge, the inner ones their middle.
 * In two columns each one of the five is a band of two by two signs, one band
 * below the other: what is close on a wide window stays close.
 */
export function boxOf(frame: Frame, cell: number, w: number, h: number): Box {
  const { columns, edge, step, lane, most, width } = frame;
  const [at, down] = [cell % COLUMNS, Math.floor(cell / COLUMNS)];
  const isWide = columns === COLUMNS;
  const column = isWide ? at : down % 2;
  const row = isWide ? down + (at % 2 ? 0.5 : 0) : at * 2 + Math.floor(down / 2);
  const x =
    column === 0
      ? edge
      : column === columns - 1
        ? width - edge - w
        : Math.round(edge + column * (most.w + lane) + (most.w - w) / 2);
  return { x, y: Math.round((row + 0.5) * step - h / 2), w, h };
}

/** How far a line runs through a box that is `air` larger on every side; 0 = it stays clear. */
export function within(from: Point, to: Point, box: Box, air = 0): number {
  let start = 0;
  let end = 1;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const sides: [move: number, room: number][] = [
    [-dx, from.x - box.x + air],
    [dx, box.x + box.w + air - from.x],
    [-dy, from.y - box.y + air],
    [dy, box.y + box.h + air - from.y],
  ];
  for (const [move, room] of sides) {
    if (move === 0) {
      if (room < 0) return 0;
    } else if (move < 0) start = Math.max(start, room / move);
    else end = Math.min(end, room / move);
  }
  return end > start ? (end - start) * Math.hypot(dx, dy) : 0;
}

export const hits = (a: Box, b: Box, air = 0): boolean =>
  a.x < b.x + b.w + air && a.x + a.w + air > b.x && a.y < b.y + b.h + air && a.y + a.h + air > b.y;

/** Where the line from a point inside a box leaves it. */
function leave(from: Point, to: Point, box: Box): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  let part = 1;
  if (dx > 0) part = Math.min(part, (box.x + box.w - from.x) / dx);
  if (dx < 0) part = Math.min(part, (box.x - from.x) / dx);
  if (dy > 0) part = Math.min(part, (box.y + box.h - from.y) / dy);
  if (dy < 0) part = Math.min(part, (box.y - from.y) / dy);
  return { x: from.x + dx * part, y: from.y + dy * part };
}

export interface Path {
  a: string;
  b: string;
  weight: number;
  from: Point;
  to: Point;
}

/** Where a line may aim at beside the middle of a sign, in parts of its size. */
const AIMS = [0, -0.18, 0.18, -0.32, 0.32];
const AIR = 7;

/** A straight way between two signs that keeps clear of all others, or null. */
function wayBetween(a: Box, b: Box, others: readonly Box[]): { from: Point; to: Point } | null {
  let best: { from: Point; to: Point } | null = null;
  let bestOff = Infinity;
  for (const ax of AIMS)
    for (const ay of AIMS)
      for (const bx of AIMS)
        for (const by of AIMS) {
          const off = Math.abs(ax) + Math.abs(ay) + Math.abs(bx) + Math.abs(by);
          if (off >= bestOff) continue;
          const p = { x: a.x + a.w * (0.5 + ax), y: a.y + a.h * (0.5 + ay) };
          const q = { x: b.x + b.w * (0.5 + bx), y: b.y + b.h * (0.5 + by) };
          const from = leave(p, q, a);
          const to = leave(q, p, b);
          const ahead = (to.x - from.x) * (q.x - p.x) + (to.y - from.y) * (q.y - p.y);
          if (ahead <= 0 || others.some((box) => within(from, to, box, AIR) > 0)) continue;
          [best, bestOff] = [{ from, to }, off];
        }
  return best;
}

/** A slope of one or two pixels only looks broken. */
function level({ from, to }: { from: Point; to: Point }): { from: Point; to: Point } {
  if (Math.abs(from.y - to.y) < 3 && Math.abs(from.x - to.x) > 8) {
    const y = Math.round((from.y + to.y) / 2) + 0.5;
    return { from: { x: from.x, y }, to: { x: to.x, y } };
  }
  if (Math.abs(from.x - to.x) < 3) {
    const x = Math.round((from.x + to.x) / 2) + 0.5;
    return { from: { x, y: from.y }, to: { x, y: to.y } };
  }
  return { from, to };
}

/**
 * The lines that can be drawn. One that would run behind a sign is left out:
 * pointing at one of its ends still shows the other one and the reason.
 */
export function pathsOf(lines: readonly MapLine[], boxes: ReadonlyMap<string, Box>): Path[] {
  return lines.flatMap(({ a, b, weight }) => {
    const [from, to] = [boxes.get(a), boxes.get(b)];
    if (!from || !to) return [];
    const others = [...boxes.values()].filter((box) => box !== from && box !== to);
    const way = wayBetween(from, to, others);
    return way ? [{ a, b, weight, ...level(way) }] : [];
  });
}
