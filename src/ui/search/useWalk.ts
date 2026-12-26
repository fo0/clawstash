import { useCallback, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { useFieldKeys } from '../app/fieldKeys';

const PAGE = 10;

interface Walk {
  /** `data-key` of the links, from top to bottom. */
  keys: readonly string[];
  /** The chosen one. */
  at: string;
  choose: (key: string) => void;
  /** Left and right on a chosen one. */
  side?: (step: 1 | -1) => void;
  /** Enter in the field. Default: a click on the chosen one. */
  enter?: () => void;
}

/**
 * Arrows, Page keys, Home, End and Enter in a list of links, from the search
 * field (which keeps the focus) and in the list itself. The chosen row stays
 * where it is on the screen when rows above it fold up.
 */
export function useWalk({ keys, at, choose, side, enter }: Walk) {
  const box = useRef<HTMLDivElement | null>(null);
  const link = useCallback(
    (key: string) =>
      [...(box.current?.querySelectorAll<HTMLElement>('[data-key]') ?? [])].find(
        (it) => it.dataset.key === key,
      ),
    [],
  );
  const moved = useRef<{ key: string; top: number; by: 'click' | 'field' | 'list' } | null>(null);

  const take = (key: string, by: 'click' | 'field' | 'list') => {
    moved.current = { key, top: link(key)?.getBoundingClientRect().top ?? 0, by };
    choose(key);
  };
  useLayoutEffect(() => {
    const { key, top, by } = moved.current ?? { key: '', top: 0, by: 'click' };
    const target = key === at && key ? link(key) : undefined;
    moved.current = null;
    if (!target) return;
    const scroller = target.closest('[data-scroll]');
    if (scroller) scroller.scrollTop += target.getBoundingClientRect().top - top;
    if (by === 'click') return;
    target.scrollIntoView?.({ block: 'nearest' });
    if (by === 'list') target.focus({ preventScroll: true });
  }, [at, link]);

  const step = (key: string, by: 'field' | 'list'): boolean => {
    const last = keys.length - 1;
    const now = keys.indexOf(at);
    const next: Record<string, number> = {
      ArrowDown: now + 1,
      ArrowUp: now - 1,
      PageDown: now + PAGE,
      PageUp: now - PAGE,
      ...(by === 'list' && { Home: 0, End: last }),
    };
    const to = next[key];
    if (to === undefined || last < 0) return false;
    const target = keys[Math.max(0, Math.min(to, last))]!;
    if (target !== at) take(target, by);
    return true;
  };

  useFieldKeys((event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (enter) enter();
      else link(at)?.click();
    } else if (step(event.key, 'field')) event.preventDefault();
  });

  return {
    box,
    link,
    /** For a click: the row is chosen and stays under the pointer. */
    pick: (key: string) => take(key, 'click'),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const sideways = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (sideways && side) side(sideways);
      else if (!step(event.key, 'list')) return;
      event.preventDefault();
    },
  };
}
