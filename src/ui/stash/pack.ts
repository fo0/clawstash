/**
 * Where the columns of a page end. Pure arithmetic: `measure.ts` reads the
 * file once as a single long column and cuts it into pieces, this chooses the
 * piece each column starts with, and the browser then lays the columns out.
 *
 * The choice is the cheapest way through all pieces. A hole at the end of a
 * column costs, a cut costs what the piece says, and what is left at the end
 * is shared between the columns of the last page. So a table is cut only where
 * moving it whole would leave a hole, and a heading never stands alone.
 */
export interface Piece {
  /** Place in the single long column. */
  top: number;
  bottom: number;
  /** Price of a column that ends right before this piece: 0 is a good place, 4 a bad one. */
  cut: number;
  /** Height that comes on top when a column starts here: the repeated head of a table, a padding. */
  lead?: number;
  /** Height that comes below when a column ends after it. */
  tail?: number;
  /** The first piece of a file. */
  opens?: boolean;
}

export interface Packed {
  /** Index of the piece each column starts with. */
  starts: number[];
  /** Number of columns; more than `starts` when a piece is higher than one column. */
  columns: number;
}

interface Room {
  height: number;
  /** Columns side by side on one page. */
  across: number;
  /** Columns of the first page that are taken already. */
  taken?: number;
  /** Something else goes on behind the last column: nothing has to be shared out. */
  follows?: boolean;
}

/** 0 from `share` on, rising to 1 over the next `over` below it: no step, or a pixel decides. */
const below = (full: number, share: number, over: number) =>
  Math.max(0, Math.min(1, (share - full) / over));
/** What an empty part of a column costs; `full` is the share that is filled, 0 to 1. */
const atTheEnd = (full: number) =>
  below(full, 0.72, 0.72) ** 2 + 0.35 * (1 - full) + 1.2 * below(full, 0.34, 0.1);
/** While pages follow, a hole is worse than a table that goes on under its repeated head. */
const inBetween = (full: number) => atTheEnd(full) * 1.7 + 2 * below(full, 0.66, 0.25);
/** Holes of the same size cost this much more at the start, which everyone sees. */
const EARLY = 0.5;
/** An empty column on the first and on any later page: rather there than as holes on the way. */
const LEFT = [0.35, 0.15];
/** A file that begins below another one and does not end there. */
const TORN = 0.9;

interface Step {
  cost: number;
  from: number;
  slot: number;
  columns: number;
}

export function pack(
  pieces: readonly Piece[],
  { height, across, taken = 0, follows }: Room,
): Packed {
  const n = pieces.length;
  if (n === 0 || !(height > 0)) return { starts: n ? [0] : [], columns: n ? 1 : 0 };
  const end = pieces[n - 1].bottom;

  /** Last piece of the file each piece belongs to. */
  const ends: number[] = [];
  for (let i = n - 1, last = n - 1; i >= 0; i--) {
    ends[i] = last;
    if (pieces[i].opens) last = i - 1;
  }

  // best[i][slot]: the cheapest way to have the pieces before i in finished
  // columns. Slots 0 … across-1 are the first page, the next ones any later page.
  const best: (Step | undefined)[][] = Array.from({ length: n + 1 }, () => []);
  best[0][taken] = { cost: 0, from: -1, slot: 0, columns: 0 };
  const after = (slot: number, columns: number) => {
    const next = slot + columns;
    return next < across ? next : across + (next % across);
  };

  for (let i = 0; i < n; i++) {
    for (let slot = 0; slot < across * 2; slot++) {
      const now = best[i][slot];
      if (!now) continue;
      const first = pieces[i];
      const left = height * (across - (slot % across) - 1);
      const early = 1 + EARLY * (1 - i / n);
      let opened = -1;
      for (let j = i; j < n; j++) {
        const piece = pieces[j];
        if (j > i && piece.opens) opened = j;
        const high = piece.bottom - first.top + (first.lead ?? 0) + (piece.tail ?? 0);
        const over = high > height;
        if (over && j > i) break;
        const columns = over ? Math.ceil(high / height) : 1;
        const more = end - piece.bottom > left;
        const cost =
          now.cost +
          (over ? 1 : more ? inBetween(high / height) * early : atTheEnd(high / height)) +
          (j + 1 < n ? pieces[j + 1].cut : 0) +
          (opened > 0 && ends[opened] > j ? TORN : 0);
        const to = after(slot, columns);
        const known = best[j + 1][to];
        if (!known || cost < known.cost - 1e-9) {
          best[j + 1][to] = { cost, from: i, slot, columns };
        }
      }
    }
  }

  let at = -1;
  let lowest = Infinity;
  best[n].forEach((step, slot) => {
    const free = follows ? 0 : (across - (slot % across)) % across;
    const cost = step!.cost + free * LEFT[slot < across ? 0 : 1];
    if (cost < lowest) [lowest, at] = [cost, slot];
  });
  const starts: number[] = [];
  let columns = 0;
  for (let i = n; i > 0;) {
    const step = best[i][at]!;
    starts.unshift(step.from);
    columns += step.columns;
    [i, at] = [step.from, step.slot];
  }
  return { starts, columns };
}

/** Space between two columns. */
export const GAP = 44;
/** Narrowest column that still reads well at the normal size of text. */
const LEAST = 392;
const LEAST_LARGE = 345;
/** Widest line of text; a single column is not wider and stands in the middle. */
export const WIDEST = 820;

export interface Columns {
  across: number;
  width: number;
}

/** As many columns as fit side by side, up to `most`. `need` is the width the widest table asks for. */
export function columnsFor(width: number, need = 0, zoom = 1, most = Infinity): Columns {
  const least = Math.max(zoom > 1 ? LEAST_LARGE * zoom : LEAST, need * zoom);
  const across = Math.max(1, Math.min(most, Math.floor((width + GAP) / (least + GAP))));
  if (across === 1) return { across, width: Math.min(width, Math.max(WIDEST * zoom, need * zoom)) };
  return { across, width: Math.floor((width - (across - 1) * GAP) / across) };
}

/** First column of a sheet over `columns` columns: it never lies across two pages. */
export function startOf(next: number, columns: number, across: number): number {
  const free = across - (next % across);
  return columns > free ? next + free : next;
}
