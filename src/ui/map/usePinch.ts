import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { isBlocked } from '../app/useKeys';

/** Turns of the wheel that fingers twice as far apart are worth. */
const TURNS = 2.6;
/** Fingers this close touch each other: what they still do is no zoom. */
const LEAST_PX = 36;

type Finger = Pick<Touch, 'clientX' | 'clientY'>;

export interface Pinch {
  /** Two fingers are down: nothing comes to rest until they are gone. */
  onHold: () => void;
  /** As turns of the wheel, more than 0 to a longer time, and the point between the fingers. */
  onTurn: (turns: number, at: Finger) => void;
  onLetGo: () => void;
}

const apart = ([a, b]: readonly Finger[]) =>
  Math.max(LEAST_PX, Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY));

/** The page itself is enlarged, by fingers on another screen: here is the only place to take that back. */
const isEnlarged = () => (window.visualViewport?.scale ?? 1) > 1.01;

/** Turns of the wheel for fingers that were `from` pixels apart and are `to` now. */
export const turnsBetween = (from: number, to: number): number => TURNS * Math.log2(from / to);

/**
 * Two fingers on an element: spread they come closer, to a shorter time. One finger
 * is left to the browser, which taps, scrolls and reloads with it. The listeners are
 * not passive, else the browser would zoom the page, and those of React are.
 */
export function usePinch(element: RefObject<HTMLElement | null>, pinch: Pinch): void {
  const latest = useRef(pinch);
  useLayoutEffect(() => {
    latest.current = pinch;
  });
  useEffect(() => {
    const { current } = element;
    if (!current) return;
    /** Their distance; null while there are not two of them. */
    let last: number | null = null;
    /** From the second finger on until the last one is up. */
    let isOurs = false;
    /** One that the browser already acts on is no longer ours to take. */
    const take = (event: Event) => {
      if (isOurs && event.cancelable) event.preventDefault();
    };
    const fingers = ({ touches }: TouchEvent) =>
      [...touches].filter(({ target }) => current.contains(target as Node)).slice(0, 2);

    const onTouch = (event: TouchEvent) => {
      const two = fingers(event);
      if (two.length === 2 && (isOurs || !(isBlocked() || isEnlarged()))) {
        // Another finger, another distance: it goes on from there.
        if (last === null) latest.current.onHold();
        last = apart(two);
        isOurs = true;
      }
      take(event);
    };
    const onMove = (event: TouchEvent) => {
      if (!isOurs) return;
      take(event);
      const two = fingers(event);
      if (last === null || two.length < 2) return;
      const now = apart(two);
      const [a, b] = two as [Touch, Touch];
      const at = { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 };
      latest.current.onTurn(turnsBetween(last, now), at);
      last = now;
    };
    const onEnd = (event: TouchEvent) => {
      if (!isOurs) return;
      // No click follows, so no sign opens under the last finger.
      take(event);
      const two = fingers(event);
      if (two.length === 2) {
        last = apart(two);
        return;
      }
      if (last !== null) latest.current.onLetGo();
      last = null;
      isOurs = event.touches.length > 0;
    };
    // Otherwise as the style sheet has it.
    const allow = () => void (current.style.touchAction = isEnlarged() ? 'auto' : '');
    allow();

    const options = { passive: false };
    current.addEventListener('touchstart', onTouch, options);
    current.addEventListener('touchmove', onMove, options);
    current.addEventListener('touchend', onEnd, options);
    current.addEventListener('touchcancel', onEnd, options);
    // Safari tells of two fingers this way too, before or after the second one touches. Of a
    // trackpad as well, and that one is not ours: it enlarges the page.
    current.addEventListener('gesturestart', take, options);
    current.addEventListener('gesturechange', take, options);
    window.visualViewport?.addEventListener('resize', allow);
    return () => {
      current.removeEventListener('touchstart', onTouch);
      current.removeEventListener('touchmove', onMove);
      current.removeEventListener('touchend', onEnd);
      current.removeEventListener('touchcancel', onEnd);
      current.removeEventListener('gesturestart', take);
      current.removeEventListener('gesturechange', take);
      window.visualViewport?.removeEventListener('resize', allow);
      if (last !== null) latest.current.onLetGo();
    };
  }, [element]);
}
