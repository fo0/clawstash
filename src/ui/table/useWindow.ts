import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { StashRow } from '../../types';
import { useSize } from '../shared/useSize';

/** Rows drawn beyond the edge, so that a quick wheel shows no hole. */
const OVER = 24;
/** Before the box is measured. */
const GUESS = 30;

/**
 * Which rows of a long table stand in the window. All rows are `height` tall
 * and the box is as high as all of them together, loaded or not, so the
 * scrollbar never jumps. What was in view stays there when rows come or go above.
 */
export function useWindow(key: string, rows: readonly StashRow[], total: number, height: number) {
  const box = useRef<HTMLDivElement | null>(null);
  const [measure, size] = useSize<HTMLDivElement>();
  const [first, setFirst] = useState(0);
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      box.current = element;
      return measure(element);
    },
    [measure],
  );
  const onScroll = useCallback(() => {
    if (box.current) setFirst(Math.max(0, Math.floor(box.current.scrollTop / height)));
  }, [height]);

  const before = useRef({ key, rows });
  useLayoutEffect(() => {
    const old = before.current;
    before.current = { key, rows };
    const at = box.current?.scrollTop ?? 0;
    // At the top the newest rows are what one wants to see.
    if (!box.current || at <= 0 || old.key !== key || old.rows === rows) return;
    const top = Math.floor(at / height);
    const id = old.rows[top]?.id;
    const now = id && rows[top]?.id !== id ? rows.findIndex((row) => row.id === id) : -1;
    if (now >= 0) box.current.scrollTop = at + (now - top) * height;
  }, [key, rows, height]);

  const visible = size ? Math.ceil(size.height / height) : GUESS;
  // A list that became shorter is not scrolled yet.
  const top = Math.min(first, Math.max(0, total - 1));
  return {
    box,
    ref,
    onScroll,
    /** The first row in view, and how many fit. */
    top,
    visible,
    from: Math.max(0, top - OVER),
    to: Math.min(total, top + visible + OVER),
  };
}
