import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { lineAt } from '../shared/lines';
import type { TextEditorProps } from './TextEditor';

/** Lines above and below those in view that are drawn, too. */
const SPARE = 20;

interface Options {
  area: RefObject<HTMLTextAreaElement | null>;
  box: RefObject<HTMLDivElement | null>;
  /** A long text: the field scrolls by itself, and only the numbers in view are drawn. */
  plain: boolean;
  latest: RefObject<Pick<TextEditorProps, 'place' | 'onMove' | 'wrap'>>;
}

/** Which part of a text is in view, and how a line gets there. */
export function useTextView({ area, box, plain, latest }: Options) {
  const scroller = useCallback(
    () => (plain ? area.current : box.current) as HTMLElement | null,
    [area, box, plain],
  );
  const gutter = useRef<HTMLDivElement>(null);
  const height = useRef(22);
  const [view, setView] = useState({ first: 0, count: 60 });

  const tell = useCallback(() => {
    const element = scroller();
    if (!element || !area.current) return;
    const { place: at, onMove, wrap: broken } = latest.current;
    at.top = element.scrollTop;
    at.left = element.scrollLeft;
    let top: number;
    if (plain) {
      const first = Math.floor(at.top / height.current);
      const share = at.top / Math.max(1, element.scrollHeight);
      top = 1 + (broken ? Math.floor(share * area.current.value.split('\n').length) : first);
      const count = Math.ceil(element.clientHeight / height.current);
      const from = Math.max(0, first - SPARE);
      setView((old) => {
        const above = old.first <= Math.max(0, first - SPARE / 2);
        const below = old.first + old.count >= first + count + SPARE / 2;
        return above && below ? old : { first: from, count: count + 2 * SPARE };
      });
    } else {
      // The rows lie one under the other: half of them is left out with each look.
      const rows = element.querySelector('.ed-paint')?.children ?? [];
      let [low, high] = [0, rows.length - 1];
      while (low < high) {
        const middle = (low + high) >> 1;
        const row = rows[middle] as HTMLElement;
        if (row.offsetTop + row.offsetHeight > at.top + 4) high = middle;
        else low = middle + 1;
      }
      top = low + 1;
    }
    at.line = top;
    onMove({ top, caret: lineAt(area.current.value, at.start) });
  }, [area, latest, plain, scroller]);

  const frame = useRef(0);
  const soon = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(tell);
  }, [tell]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  /** Brings a line into view: near the top, or only as far as needed. */
  const reveal = useCallback(
    (line: number, near: boolean) => {
      const element = scroller();
      if (!element) return;
      if (!plain) {
        const row = element.querySelector('.ed-paint')?.children[line - 1] as
          HTMLElement | undefined;
        if (!row) return;
        const { offsetTop: from, offsetHeight: high } = row;
        const { scrollTop, clientHeight } = element;
        if (near) {
          if (from < scrollTop) element.scrollTop = from;
          else if (from + high > scrollTop + clientHeight) {
            element.scrollTop = from + high - clientHeight;
          }
        } else element.scrollTop = Math.max(0, from - 12);
        return;
      }
      const all = area.current!.value.split('\n').length;
      const at = latest.current.wrap
        ? ((line - 1) / all) * element.scrollHeight
        : (line - 1) * height.current;
      const seen = at >= element.scrollTop && at < element.scrollTop + element.clientHeight - 40;
      if (!near || !seen) element.scrollTop = near ? at - element.clientHeight / 2 : at;
    },
    [area, latest, plain, scroller],
  );

  return { scroller, tell, soon, reveal, gutter, height, view };
}
