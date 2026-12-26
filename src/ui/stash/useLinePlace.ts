import { useEffect, useRef, type MouseEvent } from 'react';
import type { StashRoute } from '../app/route';
import { replace, useHere } from '../app/useRoute';
import { lineElement } from '../content/outline';
import { keepPlace, placeOf } from './place';

/** How far down the line of the address stands, as a part of the height. */
const DOWN = 0.2;
/** While the text scrolls, its place is written down this often at most. */
const NOTE_MS = 150;

const numberOf = (row: HTMLElement) => Number(row.dataset.line);
/** Lines a row stands for: a piece that is not drawn yet is one row of many lines. */
const countOf = (row: HTMLElement) =>
  Number(row.dataset.end ?? row.dataset.line) - numberOf(row) + 1;

/** The first line in view, 0 at the very top. */
export function topLine(scroller: HTMLElement): number {
  if (scroller.scrollTop < 1) return 0;
  const { top } = scroller.getBoundingClientRect();
  const rows = scroller.querySelectorAll<HTMLElement>('[data-line]');
  let from = 0;
  let to = rows.length - 1;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (rows[middle]!.getBoundingClientRect().bottom > top + 1) to = middle;
    else from = middle + 1;
  }
  const row = rows[from];
  if (!row) return 0;
  const box = row.getBoundingClientRect();
  const inside = box.height > 0 ? Math.max(0, (top - box.top) / box.height) : 0;
  return numberOf(row) + Math.floor(inside * countOf(row));
}

/**
 * Keeps the reader of a source text at their line, not at a number of pixels:
 * a long text is drawn where one looks, so its height changes. The place is the
 * one the tab Page uses: Back, a reload and the way between the two tabs lead
 * to the same line. Without one the line of the address comes into view.
 * `wish` counts the clicks on names of files: also the one shown starts anew.
 */
export function useLinePlace(route: StashRoute, file: string, wish: number) {
  const box = useRef<HTMLDivElement | null>(null);
  const { visit } = useHere();
  const goalOf = (line: number) => `${visit} ${wish} ${line} ${file}`;
  const goal = goalOf(route.line);
  /** The line was chosen here by a click, so it is in view. */
  const chosen = useRef('');
  const at = useRef(route);
  useEffect(() => {
    at.current = route;
  });

  useEffect(() => {
    const scroller = box.current;
    if (!scroller) return;
    let timer = 0;
    let free = chosen.current === goal;
    chosen.current = '';
    const kept = placeOf(at.current);
    const own = kept?.file === file ? kept : null;
    const line = own ? own.line : at.current.line;
    const aim = () => {
      if (free) return;
      const row = line > 0 ? lineElement(scroller, line) : null;
      if (!row) return void (scroller.scrollTop = 0);
      const { top, height } = row.getBoundingClientRect();
      const inside = ((line - numberOf(row)) / countOf(row)) * height;
      const down = own ? 0 : scroller.clientHeight * DOWN;
      scroller.scrollTop += top + inside - scroller.getBoundingClientRect().top - down;
    };
    aim();
    // What is drawn later moves the text: it aims again until the reader moves.
    const watch = new ResizeObserver(aim);
    for (const child of scroller.children) watch.observe(child);
    const release = () => void (free = true);
    const note = () => {
      if (!free) return;
      timer ||= window.setTimeout(() => {
        timer = 0;
        keepPlace(at.current, { file, line: topLine(scroller) });
      }, NOTE_MS);
    };
    const acts = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;
    acts.forEach((act) => scroller.addEventListener(act, release, { passive: true }));
    scroller.addEventListener('scroll', note, { passive: true });
    return () => {
      clearTimeout(timer);
      watch.disconnect();
      acts.forEach((act) => scroller.removeEventListener(act, release));
      scroller.removeEventListener('scroll', note);
    };
  }, [goal, file]);

  /** A click on a line number: the address names the line, nothing moves. */
  const onClick = (event: MouseEvent) => {
    const { current: scroller } = box;
    const row = (event.target as Element).closest('.in-n')?.closest<HTMLElement>('[data-line]');
    if (!row || !scroller) return;
    const line = numberOf(row);
    if (line === route.line) return;
    const next: StashRoute = { ...route, file, line };
    chosen.current = goalOf(line);
    keepPlace(next, { file, line: topLine(scroller) });
    replace(next);
  };
  return { box, onClick };
}
