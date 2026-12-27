import { lineElement } from '../content/outline';
import { EDGE, type Book } from './layout';
import type { Place } from './place';

/** From a place in a file to its page and back, read off the mounted page. */

/** What stays visible above a line that was scrolled to. */
const ABOVE = 48;

const fileIn = (view: HTMLElement, name: string) =>
  [...view.querySelectorAll<HTMLElement>('[data-file]')].find((el) => el.dataset.file === name);

/** Top left corner of a line; inside a block over several columns it is worked out. */
function cornerOf(el: HTMLElement, line: number): { x: number; y: number } {
  const rects = [...el.getClientRects()].filter((rect) => rect.width > 0);
  if (rects.length === 0) {
    const box = el.getBoundingClientRect();
    return { x: box.left, y: box.top };
  }
  const from = Number(el.dataset.line);
  const to = Number(el.dataset.end ?? from);
  let left = 0;
  if (line > from && to > from) {
    const whole = rects.reduce((sum, rect) => sum + rect.height, 0);
    left = (whole * (line - from)) / (to - from + 1);
  }
  for (const rect of rects) {
    if (left < rect.height) return { x: rect.left, y: rect.top + left };
    left -= rect.height;
  }
  return { x: rects[rects.length - 1].left, y: rects[rects.length - 1].bottom };
}

/** Page an element or a place inside the strip lies on. */
export function pageOf(view: HTMLElement, book: Book, x: number): number {
  const strip = view.querySelector('.sp-strip');
  if (!strip || !book.turn) return 0;
  const page = Math.floor((x - strip.getBoundingClientRect().left + EDGE / 2) / book.turn);
  return Math.max(0, Math.min(book.pages - 1, page));
}

const ROLLS = "[data-part='long'], [data-part='html'], [data-wide]";
/** The box that scrolls down around an element, if there is one: in one column the whole view. */
export const rollOf = (el: Element | null | undefined): HTMLElement | null =>
  el?.closest<HTMLElement>("[data-mode='roll']") ?? el?.closest<HTMLElement>(ROLLS) ?? null;

/** Goes to a place and returns its page. */
export function show(view: HTMLElement, book: Book, { file, line }: Place): number {
  const box = fileIn(view, file) ?? view.querySelector<HTMLElement>('[data-file]');
  if (!box) return 0;
  const el = line > 0 ? lineElement(box, line) : null;
  const at = el ? cornerOf(el, line) : null;
  const page = pageOf(view, book, at?.x ?? box.getClientRects()[0]?.left ?? 0);
  if (book.mode === 'pages') view.scrollLeft = page * book.turn;
  const roll = rollOf(el ?? box);
  if (roll) {
    const y = at?.y ?? box.getBoundingClientRect().top;
    const first = !at && !box.previousElementSibling && !box.parentElement?.previousElementSibling;
    const down = roll.scrollTop + y - roll.getBoundingClientRect().top - (at ? ABOVE : 0);
    roll.scrollTop = first ? 0 : down;
  }
  return page;
}

/** Names of the files that show on a page. */
export function filesOn(view: HTMLElement, book: Book, page: number): string[] {
  const own = (x: number) => pageOf(view, book, x) === page;
  return [...view.querySelectorAll<HTMLElement>('[data-file]')]
    .filter((file) => [...file.getClientRects()].some((box) => box.width > 0 && own(box.left)))
    .map((file) => file.dataset.file ?? '');
}

/** What stands at the top of a page, or at the top of what has been scrolled to. */
export function placeAt(view: HTMLElement, book: Book, page: number): Place | null {
  const box = view.getBoundingClientRect();
  if (book.mode === 'roll') return placeUnder(box);
  const strip = view.querySelector('.sp-strip');
  if (!strip) return null;
  const left = strip.getBoundingClientRect().left + page * book.turn - EDGE / 2;
  const right = left + book.turn;
  const inside = (rects: DOMRectList) =>
    [...rects].findIndex((rect) => rect.width > 0 && rect.left >= left && rect.left < right);
  for (const file of view.querySelectorAll<HTMLElement>('[data-file]')) {
    if (inside(file.getClientRects()) < 0) continue;
    const name = file.dataset.file ?? '';
    if (rollOf(file)) return placeUnder(box) ?? { file: name, line: 0 };
    // It starts here: the page shows its head, not its first line.
    const own = file.getClientRects()[0];
    for (const el of file.querySelectorAll<HTMLElement>('[data-line]')) {
      const rects = el.getClientRects();
      const at = inside(rects);
      if (at < 0) continue;
      const from = Number(el.dataset.line);
      if (at === 0) return { file: name, line: own.left >= left && from < 2 ? 0 : from };
      const to = Number(el.dataset.end ?? from);
      const heights = [...rects].map((rect) => rect.height);
      const before = heights.slice(0, at).reduce((sum, h) => sum + h, 0);
      const whole = heights.reduce((sum, h) => sum + h, 0);
      return { file: name, line: from + Math.ceil(((to - from + 1) * before) / whole) };
    }
    return { file: name, line: 0 };
  }
  return null;
}

function placeUnder(box: DOMRect): Place | null {
  const x = box.left + box.width / 2;
  let file = '';
  for (const y of [ABOVE + 2, ABOVE + 26, ABOVE + 60, ABOVE + 120]) {
    const el = document.elementFromPoint?.(x, box.top + y);
    const line = el?.closest<HTMLElement>('[data-line]')?.dataset.line;
    file ||= el?.closest<HTMLElement>('[data-file]')?.dataset.file ?? '';
    if (line && file) return { file, line: Number(line) };
  }
  return file ? { file, line: 0 } : null;
}
