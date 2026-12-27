import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { isBlocked } from '../app/useKeys';
import { zoom } from './span';
import { useMapView } from './view';

/** One turn of the wheel in pixels, and the most one event may count: some mice add up. */
const TURN_PX = 100;
const MOST_TURNS = 2;
const LINE_PX = 100 / 3;
const PAGE_PX = 800;

/** Turns of the wheel in an event, whatever unit the browser counts in. */
export function turnsOf({ deltaMode, deltaY }: Pick<WheelEvent, 'deltaMode' | 'deltaY'>): number {
  const pixels = deltaY * (deltaMode === 1 ? LINE_PX : deltaMode === 2 ? PAGE_PX : 1);
  return Math.max(-MOST_TURNS, Math.min(MOST_TURNS, pixels / TURN_PX));
}

/** Ctrl and Cmd zoom the page, and with a menu open the wheel rests like the keys. */
const isOurs = ({ ctrlKey, metaKey, deltaX, deltaY }: WheelEvent) =>
  !ctrlKey && !metaKey && Math.abs(deltaY) >= Math.abs(deltaX) && !isBlocked();

/**
 * Turns of the wheel over an element, more than 0 towards the hand. Not `onWheel`
 * of React, which can only watch: at the end of a page the browser would let the
 * whole window bounce with every turn.
 */
export function useWheel(
  element: RefObject<HTMLElement | null>,
  onTurn: (turns: number, event: WheelEvent) => void,
): void {
  const latest = useRef(onTurn);
  useLayoutEffect(() => {
    latest.current = onTurn;
  });
  useEffect(() => {
    const { current } = element;
    const onWheel = (event: WheelEvent) => {
      if (!isOurs(event)) return;
      event.preventDefault();
      latest.current(turnsOf(event), event);
    };
    current?.addEventListener('wheel', onWheel, { passive: false });
    return () => current?.removeEventListener('wheel', onWheel);
  }, [element]);
}

/** Where there is no picture to move, a turn of the wheel does what the keys do. */
export function useSteps(element: RefObject<HTMLElement | null>): void {
  const { time } = useMapView();
  const sum = useRef(0);
  useWheel(element, (turns) => {
    sum.current += turns;
    if (Math.abs(sum.current) < 1) return;
    zoom(time, sum.current > 0 ? -1 : 1);
    sum.current = 0;
  });
}
