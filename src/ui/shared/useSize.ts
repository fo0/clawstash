import { useCallback, useState } from 'react';

/**
 * The inner size of a box, for what CSS cannot lay out (the map, windowed
 * lists). Undefined until it is measured; that is before the first paint.
 *
 *     const [ref, size] = useSize<HTMLDivElement>();
 *     <div ref={ref}>{size && <Plane width={size.width} height={size.height} />}</div>
 *
 * For phone or not: `useApp().width`, or `@container app (max-width: 699px)`.
 */
export interface Size {
  width: number;
  height: number;
}

export function useSize<E extends HTMLElement>(): [(element: E | null) => void, Size | undefined] {
  const [size, setSize] = useState<Size>();
  const ref = useCallback((element: E | null) => {
    if (!element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      setSize((old) => (old?.width === width && old.height === height ? old : { width, height }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return [ref, size];
}
