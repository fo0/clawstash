import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useSize, type Size } from '../shared/useSize';
import { barOf } from './layout';

/**
 * The room of the plane: the box of the map less the row above it. How high that
 * row is, its style sheet and its words say (that of a search may have two lines),
 * so it is measured once it is drawn, before the first paint.
 */
export function useRoom(): [(element: HTMLDivElement | null) => void, Size | undefined] {
  const [watch, size] = useSize<HTMLDivElement>();
  const box = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState(0);
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      box.current = element;
      return watch(element);
    },
    [watch],
  );
  // After each drawing: whatever changes the row is drawn from here.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the same height again draws nothing
  useLayoutEffect(() => {
    setBar(box.current?.querySelector<HTMLElement>('.mp-bar')?.offsetHeight ?? 0);
  });
  if (!size) return [ref, undefined];
  return [ref, { width: size.width, height: size.height - (bar || barOf(size.width)) }];
}
