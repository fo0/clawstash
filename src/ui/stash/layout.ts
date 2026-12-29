import { breakAt, readBlocks } from './measure';
import { columnsFor, GAP, pack, startOf, type Columns } from './pack';
import type { PartKind } from './parts';

/**
 * The mounted files of a stash as a book: at most two columns side by side,
 * turned page by page, or one file that scrolls. All sizes are written straight to the
 * boxes, before the browser paints; React only learns what came out.
 *
 *     .sp-view               the window; its `scrollLeft` is the page. No transform:
 *       .sp-strip            a drawing in full screen could not leave one
 *         [data-part=kind]   a multi-column box, or a sheet over some columns
 *           [data-file=name]
 */
export interface Book {
  /** `roll`: one file that scrolls. */
  mode: 'pages' | 'roll';
  pages: number;
  /** From one page to the next. */
  turn: number;
  /** Laying it out keeps the reader waiting. */
  slow: boolean;
}
export const ROLL: Book = { mode: 'roll', pages: 1, turn: 0, slow: false };

/** Lower than this a page holds a few lines only: it scrolls instead. */
export const LOW = 380;
/** Longest a text may take to measure; the reader waits for it on every change of size. */
const SLOW_MS = 200;
/** A text of fewer pieces is never slow, whatever else the machine is doing. */
const FEW = 400;
/** Free space left and right of the text inside the window, for marks that stick out. */
export const EDGE = 20;
/** The same below it: the window ends there, and the pointer there asks for the band (`useAway.ts`). */
export const BELOW = 16;
/** How wide a sheet wants to be beside others; alone it takes the whole page. */
const SHEET: Record<PartKind, number> = { flow: 0, html: 760, draw: 560, long: Infinity };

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

function read(view: HTMLElement, columns: Columns, height: number): Laid {
  const { across } = columns;
  const parts = partsIn(view);
  cleared.get(view)?.forEach((run) => run());
  const undo: (() => void)[] = [];
  cleared.set(view, undo);
  view.style.setProperty('--sp-h', `${height}px`);

  const flows = parts.filter((part) => kindOf(part) === 'flow');
  for (const part of flows) {
    part.style.cssText = `width:${columns.width}px;height:auto`;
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
      const wish = parts.length > 1 ? SHEET[kindOf(part)] : Infinity;
      while (count < across && count * pitch - GAP < wish) count++;
      next = startOf(next, count, across) + count;
    }
    return count;
  });
  const { pages, used } = lineUp(parts, counts, across);
  const sum = [...blocks.values()].reduce((all, own) => all + own.length, 0);
  return { columns: counts, pages, used, blocks: sum, tight };
}

/** Writes the sizes. What the browser makes of them counts: a line more or less may move a column. */
function write(view: HTMLElement, columns: Columns, laid: Laid, height: number) {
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
      const gap = flow ? pitch - columns.width : GAP;
      part.style.cssText =
        `left:${starts[i] * pitch + (flow ? aside : lone)}px;` +
        `width:${counts[i] * pitch - gap}px;height:${height}px;` +
        (flow ? `column-count:${counts[i]};column-gap:${gap}px` : '');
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
  return { mode: 'pages' as const, pages, turn: across * pitch };
}

/** Lays the mounted files out in columns for the size the window has now. */
export function layOut(view: HTMLElement): Book {
  clear(view);
  view.dataset.mode = 'pages';
  const width = view.clientWidth - 2 * EDGE;
  const height = view.clientHeight - BELOW;
  let need = Math.max(tableNeed(view), codeNeed(view, width));
  let columns = columnsFor(width, need);
  const began = performance.now();
  let laid = read(view, columns, height);
  const slow = laid.blocks > FEW && performance.now() - began > SLOW_MS;

  // A table that still sticks out gets a wider column, up to the whole page.
  while (laid.tight && (columns.across > 1 || columns.width < width)) {
    // One column first, then that one as wide as the page.
    need = columns.across > 1 ? Math.floor(width / 2) : width;
    columns = columnsFor(width, need);
    laid = read(view, columns, height);
  }
  return { ...write(view, columns, laid, height), slow };
}

/** One file that scrolls. Its width is a matter of `page.css`; what fills the window needs its height. */
export function rollOut(view: HTMLElement): Book {
  clear(view);
  view.style.setProperty('--sp-h', `${view.clientHeight}px`);
  view.querySelector<HTMLElement>('.sp-strip')?.style.removeProperty('width');
  view.dataset.mode = 'roll';
  // A new one each time, as from `layOut`: what hangs on the layout looks again.
  return { ...ROLL };
}
