import { useEffect, useRef } from 'react';
import { HIT_CLASS } from '../content/marks';
import { lineElement } from '../content/outline';

/** How far down the line stands, as a part of the height. */
const DOWN = 0.2;

/**
 * Scrolls a box to a line of the content in it. Pictures, diagrams and late
 * views move the text: it aims again until the reader scrolls. `start` is where
 * the box stood when it was left; it counts once, for the first text.
 */
export function useAim(target: string, line: number, start: number) {
  const box = useRef<HTMLDivElement | null>(null);
  const place = `${target} ${line}`;
  const first = useRef({ place, start });
  useEffect(() => {
    const scroller = box.current;
    if (!scroller) return;
    if (first.current.place !== place) first.current = { place: '', start: 0 };
    const kept = first.current.start;
    let free = false;
    const aim = () => {
      if (free) return;
      const block = line > 0 && !kept ? lineElement(scroller, line) : null;
      // In a very long line the word itself has to come into view.
      const word =
        block && block.offsetHeight > scroller.clientHeight / 2
          ? block.querySelector(`.${HIT_CLASS}`)
          : null;
      const at = word ?? block;
      if (!at) scroller.scrollTop = kept;
      else {
        const top = at.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        scroller.scrollTop += top - scroller.clientHeight * DOWN;
      }
    };
    const release = () => void (free = true);
    aim();
    const watch = new ResizeObserver(aim);
    for (const child of scroller.children) watch.observe(child);
    const acts = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;
    acts.forEach((act) => scroller.addEventListener(act, release, { passive: true }));
    return () => {
      watch.disconnect();
      acts.forEach((act) => scroller.removeEventListener(act, release));
    };
  }, [place, line]);
  return box;
}
