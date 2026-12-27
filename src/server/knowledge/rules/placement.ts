/**
 * Places for the main stashes on the map: 5 columns of 4 rows, every second
 * column half a row lower. A line between two signs may be short, cross few
 * others and run behind no sign. All signs have the same box, so every pair of
 * cells has a fixed price, looked up while searching.
 */
export const COLUMNS = 5;
export const ROWS = 4;
export const CELLS = COLUMNS * ROWS;

/** A tie between two signs by their index. */
export type Line = readonly [a: number, b: number, weight: number];

const BEHIND_PRICE = 1600;
const CROSSING_PRICE = 130;
/** Per row from the top, so that a small store fills the top. */
const ROW_PRICE = 40;
/** For a sign without a line that is not in a column at the edge. */
const LONE_INSIDE_PRICE = 90;

const RUNS = 2;
const STEPS = 60_000;
const FIRST_HEAT = 1500;
const LAST_HEAT = 12;
/** Well under the 11 ms a slice may take, as the last steps of one are not foreseen. */
const SLICE_MS = 4;
const STEPS_BETWEEN_LOOKS = 8;

/**
 * Searches cells for `n` signs, best first come at the top. Yields about every
 * 4 ms; the same input and seed give the same cells, whatever the pauses.
 */
export function* place(n: number, lines: readonly Line[], seed = 5): Generator<void, number[]> {
  if (n > CELLS) throw new RangeError(`At most ${CELLS} signs fit on the map, got ${n}.`);
  if (n <= 0) return [];
  yield* preparePrices();
  const random = randomNumbers(seed);
  const price = pricer(n, lines);

  let best: number[] = [];
  let bestPrice = Infinity;
  const cooling = Math.pow(LAST_HEAT / FIRST_HEAT, 1 / STEPS);
  let sliceStart = performance.now();
  for (let run = 0; run < RUNS; run++) {
    // Index is a sign, or behind the signs an empty cell.
    const cells = Array.from({ length: CELLS }, (_, i) => i);
    if (run > 0) shuffle(cells, random);
    let current = price(cells);
    if (current < bestPrice) [best, bestPrice] = [cells.slice(0, n), current];
    let heat = FIRST_HEAT;
    for (let step = 0; step < STEPS; step++, heat *= cooling) {
      if (step % STEPS_BETWEEN_LOOKS === 0 && performance.now() - sliceStart > SLICE_MS) {
        yield;
        sliceStart = performance.now();
      }
      const sign = Math.floor(random() * n);
      const other = Math.floor(random() * CELLS);
      if (sign === other) continue;
      swap(cells, sign, other);
      const next = price(cells);
      if (next <= current || random() < Math.exp((current - next) / heat)) {
        current = next;
        if (current < bestPrice) [best, bestPrice] = [cells.slice(0, n), current];
      } else {
        swap(cells, sign, other);
      }
    }
  }
  return best;
}

/**
 * The free cell where one more sign costs least; `null` when all are taken.
 * `taken` holds the cell of each sign; the new sign has the index `taken.length`
 * in `lines`. No other sign moves. `among` are the cells to choose from, all without it.
 */
export function bestFreeCell(
  taken: readonly number[],
  lines: readonly Line[],
  among?: readonly number[],
): number | null {
  const price = pricer(taken.length + 1, lines);
  let best: number | null = null;
  let bestPrice = Infinity;
  for (let cell = 0; cell < CELLS; cell++) {
    if (taken.includes(cell) || (among && !among.includes(cell))) continue;
    const next = price([...taken, cell]);
    if (next < bestPrice) [best, bestPrice] = [cell, next];
  }
  return best;
}

/** Whether the line between the cells `a` and `b` runs behind a sign in one of the `taken` cells. */
export function isBehind(a: number, b: number, taken: readonly number[]): boolean {
  return (prices().between[a * CELLS + b] & cellMask(taken, taken.length)) !== 0;
}

/** Price of a placement; `cells` may be longer than `n`, the rest are empty cells. */
function pricer(n: number, allLines: readonly Line[]): (cells: readonly number[]) => number {
  const { length, between, crosses } = prices();
  const lines = allLines.filter(([a, b]) => a !== b && a >= 0 && b >= 0 && a < n && b < n);
  const isLone = Array.from({ length: n }, (_, i) => !lines.some(([a, b]) => a === i || b === i));
  /** Pair of cells of each line, for the crossings. */
  const pairs = new Int32Array(lines.length);
  return (cells) => {
    const occupied = cellMask(cells, n);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += Math.floor(cells[i] / COLUMNS) * ROW_PRICE;
      if (isLone[i] && !isAtEdge(cells[i])) sum += LONE_INSIDE_PRICE;
    }
    for (let i = 0; i < lines.length; i++) {
      const [a, b, weight] = lines[i];
      const pair = cells[a] * CELLS + cells[b];
      pairs[i] = pair;
      sum += length[pair] * (0.5 + weight) + BEHIND_PRICE * countBits(between[pair] & occupied);
    }
    for (let i = 0; i < pairs.length; i++) {
      const row = pairs[i] * CELLS * CELLS;
      for (let j = i + 1; j < pairs.length; j++) sum += CROSSING_PRICE * crosses[row + pairs[j]];
    }
    return sum;
  };
}

function isAtEdge(cell: number): boolean {
  const column = cell % COLUMNS;
  return column === 0 || column === COLUMNS - 1;
}

function cellMask(cells: readonly number[], count: number): number {
  let mask = 0;
  for (let i = 0; i < count; i++) mask |= 1 << cells[i];
  return mask;
}

function countBits(mask: number): number {
  let count = 0;
  for (let rest = mask; rest !== 0; rest &= rest - 1) count++;
  return count;
}

function swap(cells: number[], a: number, b: number): void {
  [cells[a], cells[b]] = [cells[b], cells[a]];
}

function shuffle(cells: number[], random: () => number): void {
  for (let i = cells.length - 1; i > 0; i--) swap(cells, i, Math.floor(random() * (i + 1)));
}

/** Lehmer generator: the same numbers for the same seed on every machine. */
function randomNumbers(seed: number): () => number {
  const modulus = 2147483647;
  let state = Math.abs(Math.trunc(seed)) % modulus || 1;
  return () => (state = (state * 16807) % modulus) / modulus;
}

// === Prices of cell pairs ===

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

interface Prices {
  /** By `a * CELLS + b`. */
  length: Float64Array;
  /** By pair: one bit for each cell the line between them runs behind. */
  between: Int32Array;
  /** By pair and pair: 1 when the two lines cross. */
  crosses: Uint8Array;
}

/** Windows the map is measured for, and how much their distances count. */
const WINDOWS = [
  { width: 1440, height: 756, share: 1 },
  { width: 1920, height: 860, share: 0.75 },
];
/** Height of the bar above and the line of words below the plane. */
const AROUND_PLANE = 92 + 48;
const MARGIN = 14;
const COLUMN_GAP = 40;
const MAX_SIGN_HEIGHT = 104;

let cached: Prices | undefined;

function prices(): Prices {
  for (const _pause of preparePrices());
  return cached!;
}

/** Computes the prices once per process, about 10 ms in short slices. */
function* preparePrices(): Generator<void, void> {
  if (cached) return;
  const { length, between } = pairPrices();
  const sides = sidesOf(boxesIn(WINDOWS[0]));
  const crosses = new Uint8Array(CELLS ** 4);
  for (let a = 0; a < CELLS; a++) {
    if (a % 4 === 0) yield;
    addCrossings(crosses, sides, a);
  }
  cached = { length, between, crosses };
}

function pairPrices(): Pick<Prices, 'length' | 'between'> {
  const length = new Float64Array(CELLS ** 2);
  const between = new Int32Array(CELLS ** 2);
  for (const window of WINDOWS) {
    const boxes = boxesIn(window);
    for (let a = 0; a < CELLS; a++) {
      for (let b = 0; b < CELLS; b++) {
        const pair = a * CELLS + b;
        const across = (boxes[a].centerX - boxes[b].centerX) * 0.8;
        const down = (boxes[a].centerY - boxes[b].centerY) * 1.5;
        length[pair] += Math.hypot(across, down) * window.share;
        for (let c = 0; c < CELLS; c++) {
          if (a !== b && c !== a && c !== b && runsThrough(boxes[a], boxes[b], boxes[c])) {
            between[pair] |= 1 << c;
          }
        }
      }
    }
  }
  return { length, between };
}

function boxesIn({ width, height }: { width: number; height: number }): Box[] {
  const columnWidth = (width - 2 * MARGIN) / COLUMNS;
  const rowHeight = (height - AROUND_PLANE) / (ROWS + 0.5);
  const boxWidth = columnWidth - COLUMN_GAP;
  const boxHeight = Math.min(rowHeight - MARGIN, MAX_SIGN_HEIGHT);
  return Array.from({ length: CELLS }, (_, cell) => {
    const column = cell % COLUMNS;
    const row = Math.floor(cell / COLUMNS);
    const x = MARGIN + column * columnWidth;
    const centerY = (row + (column % 2 ? 1 : 0.5)) * rowHeight;
    const y = centerY - boxHeight / 2;
    return { x, y, width: boxWidth, height: boxHeight, centerX: x + boxWidth / 2, centerY };
  });
}

/** Whether the line between two centers touches a box (Liang-Barsky). */
function runsThrough(from: Box, to: Box, box: Box): boolean {
  const dx = to.centerX - from.centerX;
  const dy = to.centerY - from.centerY;
  // Direction and distance to each side; 2 and 1 px more, as a line has a width.
  const sides = [
    [-dx, from.centerX - box.x + 2],
    [dx, box.x + box.width + 2 - from.centerX],
    [-dy, from.centerY - box.y + 1],
    [dy, box.y + box.height + 1 - from.centerY],
  ];
  let enter = 0;
  let leave = 1;
  for (const [direction, distance] of sides) {
    if (direction === 0) {
      if (distance < 0) return false;
      continue;
    }
    const at = distance / direction;
    if (direction < 0) enter = Math.max(enter, at);
    else leave = Math.min(leave, at);
  }
  return leave > enter;
}

/** By three cells: on which side of the line a-b the center of c lies, as -1, 0 or 1. */
function sidesOf(boxes: Box[]): Int8Array {
  const sides = new Int8Array(CELLS ** 3);
  for (let i = 0; i < sides.length; i++) {
    const a = boxes[Math.floor(i / CELLS ** 2)];
    const b = boxes[Math.floor(i / CELLS) % CELLS];
    const c = boxes[i % CELLS];
    sides[i] = Math.sign(
      (b.centerX - a.centerX) * (c.centerY - a.centerY) -
        (b.centerY - a.centerY) * (c.centerX - a.centerX),
    );
  }
  return sides;
}

/** Marks what crosses the lines from cell `a`: the ends of each line lie on both sides of the other. */
function addCrossings(crosses: Uint8Array, sides: Int8Array, a: number): void {
  const side = (p: number, q: number, r: number) => sides[(p * CELLS + q) * CELLS + r];
  for (let b = 0; b < CELLS; b++) {
    for (let c = 0; c < CELLS; c++) {
      for (let d = 0; d < CELLS; d++) {
        if (a === b || c === d || a === c || a === d || b === c || b === d) continue;
        if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) {
          crosses[((a * CELLS + b) * CELLS + c) * CELLS + d] = 1;
        }
      }
    }
  }
}
