import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, RefObject } from 'react';
import type { StashRow } from '../../types';

interface Props {
  box: RefObject<HTMLElement | null>;
  rows: readonly StashRow[];
  /** All there are; a step beyond the loaded ones waits for them. */
  total: number;
  want: (count: number) => void;
  /** How far Page Up and Page Down go. */
  page: number;
  /** Rows a mouse may have scrolled away from. */
  inView?: { from: number; to: number };
  /** Scrolls until row `at` can be seen; it need not be drawn yet. */
  show?: (at: number) => void;
  onSpace?: (row: StashRow) => void;
}

/**
 * The keys of the list. It is one Tab stop: the arrows go from row to row and
 * from part to part, Enter opens (the parts are links and buttons), Space
 * selects. Rows are marked `data-row={id}`, their parts `data-cell="name"`.
 */
export function useWalk(props: Props) {
  const { box, rows, total, want, page, inView, show, onSpace } = props;
  const [active, setActive] = useState('');
  const [focused, setFocused] = useState(false);
  /** Where the focus goes once that row is there. */
  const goal = useRef<{ at: number; cell: string } | null>(null);
  const [tick, setTick] = useState(0);

  const found = rows.findIndex(({ id }) => id === active);
  const away = found < 0 || (!!inView && !focused && (found < inView.from || found >= inView.to));
  const at = away ? Math.min(inView?.from ?? 0, Math.max(0, rows.length - 1)) : found;

  const move = useCallback(
    (to: number, cell = 'name') => {
      goal.current = { at: Math.max(0, Math.min(to, total - 1)), cell };
      want(goal.current.at + 1);
      setTick((n) => n + 1);
    },
    [total, want],
  );

  // More than once for a step: the row may have to be loaded and then drawn first.
  useLayoutEffect(() => {
    const { current } = goal;
    if (!current || rows.length === 0) return;
    const now = document.activeElement;
    if (now && now !== document.body && !box.current?.contains(now)) {
      goal.current = null;
      return;
    }
    if (current.at >= rows.length && rows.length < total) return;
    const to = Math.min(current.at, rows.length - 1);
    const { id } = rows[to]!;
    show?.(to);
    setActive(id);
    setFocused(true);
    const row = box.current?.querySelector(`[data-row="${id}"]`);
    const part =
      row?.querySelector<HTMLElement>(`[data-cell="${current.cell}"]`) ??
      row?.querySelector<HTMLElement>('[data-cell]');
    if (!part) return;
    goal.current = null;
    part.focus({ preventScroll: true });
    if (!show) row?.scrollIntoView({ block: 'nearest' });
  }, [tick, rows, total, active, focused, box, show]);

  const onKeyDown = (event: KeyboardEvent) => {
    const { key, target } = event;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const part = (target as Element).closest<HTMLElement>('[data-cell]');
    const row = part?.closest<HTMLElement>('[data-row]');
    if (!part || !row) return;
    const here = rows.findIndex(({ id }) => id === row.dataset.row);
    if (key === ' ' && onSpace && part instanceof HTMLAnchorElement && rows[here]) {
      event.preventDefault();
      onSpace(rows[here]);
      return;
    }
    const side = { ArrowRight: 1, ArrowLeft: -1 }[key];
    if (side) {
      const parts = [...row.querySelectorAll<HTMLElement>('[data-cell]')].filter(
        // A narrow table leaves columns out.
        (it) => it.checkVisibility?.() ?? true,
      );
      event.preventDefault();
      parts[parts.indexOf(part) + side]?.focus();
      return;
    }
    const to = {
      ArrowDown: here + 1,
      ArrowUp: here - 1,
      PageDown: here + page,
      PageUp: here - page,
      Home: 0,
      End: total - 1,
    }[key];
    if (to === undefined) return;
    event.preventDefault();
    move(to, part.dataset.cell);
  };

  return {
    /** The row Tab leads to. */
    at,
    focused,
    move,
    onKeyDown,
    onFocus: (event: FocusEvent) => {
      const row = event.target.closest<HTMLElement>('[data-row]');
      if (row) setActive(row.dataset.row ?? '');
      setFocused(!!row);
    },
    onBlur: (event: FocusEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    },
  };
}
