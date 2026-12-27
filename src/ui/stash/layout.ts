import { breakAt, readBlocks } from './measure';
import { columnsFor, GAP, pack, startOf, type Columns } from './pack';
import type { PartKind } from './parts';

/**
 * The mounted page of a stash as a book: columns side by side, turned page by
 * page, or one column that scrolls. All sizes are written straight to the
 * boxes, before the browser paints; React only learns what came out.
 *
 *     [data-view]            the window; its `scrollLeft` is the page. No transform:
 *       .sp-strip            a drawing in full screen could not leave one
 *         [data-part=kind]   a multi-column box, or a sheet over some columns
 *           [data-file=name]
 */
export interface Book {
  /** `roll`: one column that scrolls. */
  mode: 'pages' | 'roll';
  pages: number;
  across: number;
  /** From one column to the next, and from one page to the next. */
  pitch: number;
  turn: number;
  /** Laying it out keeps the reader waiting. */
  slow: boolean;
}
export const ROLL: Book = { mode: 'roll', pages: 1, across: 1, pitch: 0, turn: 0, slow: false };

/** Lower than this a page holds a few lines only: it scrolls instead. */
export const LOW = 380;
/** Longest a text may take to measure; the reader waits for it on every change of size. */
const SLOW_MS = 50;
/** A text of fewer pieces is never slow, whatever else the machine is doing. */
const FEW = 400;
/** Free space left and right of the text inside the window, for marks that stick out. */
export const EDGE = 20;
/** Sizes of a text that does not fill its page. */
const ZOOMS = [1.4, 1.3, 1.2, 1.1];
/** How wide a sheet wants to be beside others, and when there is nothing else. */
const SHEET: Record<PartKind, number> = { flow: 0, html: 760, draw: 560, long: Infinity };
const ALONE: Record<PartKind, number> = { flow: 0, html: 1100, draw: Infinity, long: Infinity };

const cleared = new WeakMap<HTMLElement, (() => void)[]>();
const partsIn = (view: HTMLElement) => [...view.querySelectorAll<HTMLElement>('[data-part]')];
const kindOf = (part: HTMLElement) => part.dataset.part as PartKind;

/** Width the widest table asks for: below it `content` turns its rows into blocks. */
const tableNeed = (view: HTMLElement): number =>
  [600, 500, 400, 300].find((step) => view.querySelector(`[data-part='flow'] .in-s${step}`)) ?? 0;

/** The same for code whose lines must not break. One that is wider than the page breaks after all. */
function codeNeed(view: HTMLElement, width: number): number {
  let need = 0;
  for (const lines of view.querySelectorAll<HTMLElement>(
    "[data-part='flow'] .in:not(.in-wrap) .in-lines",
  )) {
    delete lines.dataset.tall;
    lines.style.width = '0';
    const longest = Math.max(
      ...[...lines.querySelectorAll('.in-piece')].map((it) => it.scrollWidth),
    );
    lines.style.removeProperty('width');
    if (longest > width) lines.dataset.tall = '';
    else need = Math.max(need, longest);
  }
  return need;
}

/** Takes the breaks and sizes of the last time off. */
export function clear(view: HTMLElement): void {
  cleared.get(view)?.forEach((run) => run());
  cleared.delete(view);
  for (const part of partsIn(view)) part.removeAttribute('style');
}

interface Laid {
  /** Number of columns of each part. */
  columns: number[];
  pages: number;
  used: number;
  blocks: number;
  /** A table stays wider than the column. */
  tight: boolean;
}

/** Puts the parts one behind the other: text flows on, a sheet lies over some columns of one page. */
function lineUp(parts: HTMLElement[], columns: number[], across: number) {
  let used = 0;
  const starts = parts.map((part, i) => {
    const start = kindOf(part) === 'flow' ? used : startOf(used, columns[i], across);
    used = start + columns[i];
    return start;
  });
  return { starts, used, pages: Math.max(1, Math.ceil(used / across)) };
}

function read(view: HTMLElement, columns: Columns, height: number, zoom: number): Laid {
  const { across } = columns;
  const parts = partsIn(view);
  cleared.get(view)?.forEach((run) => run());
  const undo: (() => void)[] = [];
  cleared.set(view, undo);
  view.style.setProperty('--sp-h', `${Math.floor(height / zoom)}px`);

  const sheet = parts.length > 1 ? SHEET : ALONE;
  const flows = parts.filter((part) => kindOf(part) === 'flow');
  for (const part of flows) {
    part.style.cssText = `zoom:${zoom};width:${columns.width / zoom}px;height:auto`;
  }
  // Code higher than a column goes on in the next one, so its lines have to break.
  for (const code of view.querySelectorAll<HTMLElement>("[data-part='flow'] .code-block")) {
    if (code.getBoundingClientRect().height <= height) continue;
    code.dataset.tall = '';
    undo.push(() => delete code.dataset.tall);
  }
  // Names and addresses in a table stay in one piece, unless it gets too wide by that.
  const tables = [...view.querySelectorAll<HTMLElement>("[data-part='flow'] .in-scroll")];
  const mark = (name: 'loose' | 'wide'): boolean => {
    const over = tables.filter((box) => box.scrollWidth > box.clientWidth + 1);
    over.forEach((box) => (box.dataset[name] = ''));
    undo.push(() => over.forEach((box) => delete box.dataset[name]));
    return over.length > 0;
  };
  const tight = mark('loose') && mark('wide');

  // Everything is read first, then written: one pass of layout for all parts.
  const blocks = new Map(flows.map((part) => [part, readBlocks(part, height)]));
  let next = 0;
  const counts = parts.map((part, i) => {
    const own = blocks.get(part);
    let count = 1;
    if (own) {
      const room = { height, across, taken: next % across, follows: i < parts.length - 1 };
      const packed = pack(own, room);
      undo.push(breakAt(own, packed.starts));
      count = packed.columns;
      next += count;
    } else {
      const pitch = columns.width + GAP;
      while (count < across && count * pitch - GAP < sheet[kindOf(part)]) count++;
      next = startOf(next, count, across) + count;
    }
    return count;
  });
  const { pages, used } = lineUp(parts, counts, across);
  const sum = [...blocks.values()].reduce((all, own) => all + own.length, 0);
  return { columns: counts, pages, used, blocks: sum, tight };
}

/** Writes the sizes. What the browser makes of them counts: a line more or less may move a column. */
function write(view: HTMLElement, columns: Columns, laid: Laid, height: number, zoom: number) {
  const parts = partsIn(view);
  const { across } = columns;
  const width = view.clientWidth - 2 * EDGE;
  const pitch = (across === 1 ? width : columns.width) + GAP;
  const lone = laid.pages === 1 && laid.used < across ? ((across - laid.used) * pitch) / 2 : 0;
  const aside = across === 1 ? (width - columns.width) / 2 : lone;
  const put = (counts: number[]) => {
    const { starts, pages } = lineUp(parts, counts, across);
    parts.forEach((part, i) => {
      const flow = kindOf(part) === 'flow';
      const z = flow ? zoom : 1;
      const gap = flow ? pitch - columns.width : GAP;
      part.style.cssText =
        `zoom:${z};left:${(starts[i] * pitch + (flow ? aside : lone)) / z}px;` +
        `width:${(counts[i] * pitch - gap) / z}px;height:${height / z}px;` +
        (flow ? `column-count:${counts[i]};column-gap:${gap / z}px` : '');
    });
    view
      .querySelector<HTMLElement>('.sp-strip')
      ?.style.setProperty('width', `${pages * across * pitch}px`);
    return pages;
  };
  let pages = put(laid.columns);
  const real = parts.map((part, i) => {
    const rects = part.lastElementChild?.getClientRects();
    if (kindOf(part) !== 'flow' || !rects?.length) return laid.columns[i];
    const end = rects[rects.length - 1].right - part.getBoundingClientRect().left;
    return Math.max(1, Math.ceil((end - 1) / pitch));
  });
  if (real.some((count, i) => count !== laid.columns[i])) pages = put(real);
  return { mode: 'pages' as const, pages, across, pitch, turn: across * pitch };
}

/**
 * Lays the mounted files out in columns for the size the window has now. With
 * `most` the reader has chosen the columns: a short text is not fitted to its page.
 */
export function layOut(view: HTMLElement, most = Infinity): Book {
  clear(view);
  view.dataset.mode = 'pages';
  const width = view.clientWidth - 2 * EDGE;
  const height = view.clientHeight;
  let need = Math.max(tableNeed(view), codeNeed(view, width));
  let zoom = 1;
  let columns = columnsFor(width, need, zoom, most);
  const began = performance.now();
  let laid = read(view, columns, height, zoom);
  const slow = laid.blocks > FEW && performance.now() - began > SLOW_MS;

  // A table that still sticks out gets a wider column, up to the whole page.
  while (laid.tight && (columns.across > 1 || columns.width < width)) {
    need = columns.across > 1 ? needFor(width, columns.across - 1) : width;
    columns = columnsFor(width, need, zoom, most);
    laid = read(view, columns, height, zoom);
  }
  // A text of one page is set larger while it stays one, and in few, wide columns.
  const fitted = most === Infinity && partsIn(view).every((part) => kindOf(part) === 'flow');
  if (fitted && laid.pages === 1) {
    const fits = (next: Columns, z: number): boolean => {
      const tried = read(view, next, height, z);
      if (tried.pages > 1 || (tried.tight && !laid.tight)) return false;
      [columns, laid, zoom] = [next, tried, z];
      return true;
    };
    const larger = ZOOMS.some((z) => fits(columnsFor(width, need, z), z));
    let fewer = larger || columns.across > 1;
    while (fewer && columns.across > 1) {
      const least = needFor(width, columns.across - 1) / zoom;
      fewer = fits(columnsFor(width, Math.max(need, least), zoom), zoom);
    }
    // The last try did not fit: back to the one that did.
    laid = read(view, columns, height, zoom);
  }
  return { ...write(view, columns, laid, height, zoom), slow };
}

/** Smallest need that leaves at most `across` columns. */
function needFor(width: number, across: number): number {
  return Math.floor((width + GAP) / (across + 1) - GAP) + 1;
}

/** One column that scrolls: by choice, the phone, a low window, a text that takes too long to lay out. */
export function rollOut(view: HTMLElement): Book {
  clear(view);
  view.style.removeProperty('--sp-h');
  view.querySelector<HTMLElement>('.sp-strip')?.style.removeProperty('width');
  view.dataset.mode = 'roll';
  // A new one each time, as from `layOut`: what hangs on the layout looks again.
  return { ...ROLL };
}
