import type { MapLine } from '../../knowledge-types';
import type { Type } from './words';

/**
 * Where everything on the map stands. Pure, and made of the size of the window
 * only: 5 columns of 4 signs, every second column half a row lower, as the
 * server lays them out (`rules/placement.ts`). What a stash says never changes
 * the place of a sign, neither its own nor another one's.
 */
export const COLUMNS = 5;
export const EDGE = 16;
/** The row above the plane. */
export const BAR = 40;
export const FOOT_LINE = 20;

/** Below this there is no room for five columns or four rows; then the list is shown. */
export const LEAST_WIDTH = 1000;
const LEAST_STEP = 58;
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
export interface Frame {
  width: number;
  height: number;
  /** Height above the names at the foot. */
  plane: number;
  /** From one sign to the next one below it. */
  step: number;
  lane: number;
  /** The most a sign may measure. */
  most: { w: number; h: number };
  /** 1 on a window of about 1600 x 900. */
  scale: number;
  names: Record<1 | 2 | 3, Lettering>;
  body: Lettering;
  small: Lettering;
  pad: { x: number; y: number };
  foot: { y: number; h: number; rows: number; type: Type };
}

const between = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));

export function frameOf(width: number, height: number): Frame | null {
  if (width < LEAST_WIDTH) return null;
  const room = width - EDGE * 2;
  const rows = Math.min(
    height >= 620 ? 4 : height >= 530 ? 3 : height >= 430 ? 2 : 1,
    Math.ceil(FOOT_WIDTH / room),
  );
  const foot = rows * FOOT_LINE + 15;
  const plane = height - foot - 6;
  const step = plane / 4.5;
  if (step < LEAST_STEP) return null;
  // The outer columns stand at the edges, so all four lanes are equally wide.
  const lane = between(38, width * 0.031, 84);
  const column = Math.floor((room - lane * 4) / COLUMNS);
  const scale = between(0.62, Math.min(step / 144, column / 268), 1.42);
  const name = (size: number, weight: number, tight: number): Lettering => {
    const px = Math.max(15.5, size * scale);
    return { size: px, weight, tight, line: px * 1.1 };
  };
  const body = between(13, 13.5 * scale, 16.5);
  const small = between(12, 12 * scale, 14);
  return {
    width,
    height,
    plane,
    step,
    lane,
    most: { w: column, h: Math.floor(step - Math.max(18, step * 0.15)) },
    scale,
    names: {
      3: name(25, 800, -0.03),
      2: name(20, 800, -0.03),
      1: name(17, 700, -0.022),
    },
    body: { size: body, weight: 400, line: Math.round(body * 1.36) },
    small: { size: small, weight: 400, line: Math.round(small * 1.4) },
    pad: { x: Math.round(Math.max(9, 12 * scale)), y: Math.round(Math.max(6, 8 * scale)) },
    foot: {
      y: height - foot,
      h: foot,
      rows,
      type: { size: width >= 1600 ? 13 : 12.5, weight: 400 },
    },
  };
}

/** The box of a sign: outer columns keep their edge, the inner ones their middle. */
export function boxOf({ step, lane, most, width }: Frame, cell: number, w: number, h: number): Box {
  const column = cell % COLUMNS;
  const row = Math.floor(cell / COLUMNS);
  const left = EDGE + column * (most.w + lane);
  const middle = (row + (column % 2 ? 1 : 0.5)) * step;
  const x =
    column === 0
      ? left
      : column === COLUMNS - 1
        ? width - EDGE - w
        : Math.round(left + (most.w - w) / 2);
  return { x, y: Math.round(middle - h / 2), w, h };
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
