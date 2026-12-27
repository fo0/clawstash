import { useRef, type TouchEvent, type WheelEvent } from 'react';
import { useKeys } from '../app/useKeys';
import { rollOf } from './spots';

/** A push of the wheel this long turns one page; a trackpad goes on sending long after it. */
const PUSH = 50;
const QUIET_MS = 90;
const NEW_PUSH_MS = 220;
/** After a sheet has scrolled, the wheel needs this rest before it turns the page. */
const REST_MS = 400;
const SWIPE = 44;

interface Options {
  /** The page is turned; else it scrolls by itself. */
  pages: boolean;
  /** The box that scrolls down on the page shown now. */
  roll: () => HTMLElement | null;
  turn: (by: number) => void;
  toEnd: (last: boolean) => void;
}

/** A box the reader is over that can still scroll sideways by itself. */
function sideways(target: EventTarget | null): HTMLElement | null {
  const at = target instanceof Element ? target.closest<HTMLElement>('pre, .in-scroll') : null;
  return at && at.scrollWidth > at.clientWidth + 1 ? at : null;
}

/** Wheel, finger and keys turn the pages; inside a long sheet they scroll it first. */
export function useTurning({ pages, roll, turn, toEnd }: Options) {
  const wheel = useRef({ at: 0, sum: 0, done: false, rolled: 0 });
  const touch = useRef<[number, number] | null>(null);

  const onWheel = (event: WheelEvent) => {
    if (!pages || event.ctrlKey) return;
    const { deltaX, deltaY, target } = event;
    const across = Math.abs(deltaX) > Math.abs(deltaY);
    if (across && sideways(target)) return;
    const by = across ? deltaX : deltaY;
    const it = wheel.current;
    const now = Date.now();
    const box = rollOf(target as Element);
    if (box && !across) {
      const down = box.scrollTop + box.clientHeight < box.scrollHeight - 2;
      if (by > 0 ? down : box.scrollTop > 1) {
        it.rolled = now;
        return;
      }
    }
    if (now - it.rolled < REST_MS) {
      it.rolled = now;
      return;
    }
    if (it.done && now - it.at < QUIET_MS) {
      it.at = now;
      return;
    }
    if (now - it.at > NEW_PUSH_MS) Object.assign(it, { sum: 0, done: false });
    it.at = now;
    it.sum += by;
    if (it.done || Math.abs(it.sum) < PUSH) return;
    it.done = true;
    turn(it.sum > 0 ? 1 : -1);
  };

  const onTouchStart = ({ touches }: TouchEvent) => {
    touch.current = touches.length === 1 ? [touches[0].clientX, touches[0].clientY] : null;
  };
  const onTouchEnd = ({ changedTouches, target }: TouchEvent) => {
    const from = touch.current;
    touch.current = null;
    if (!pages || !from || sideways(target)) return;
    const x = changedTouches[0].clientX - from[0];
    const y = changedTouches[0].clientY - from[1];
    if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y) * 1.5) turn(x < 0 ? 1 : -1);
  };

  /** The focus goes along, so the browser scrolls on by itself while the key is held. */
  const scroll = (down: number): boolean => {
    const box = roll();
    if (!box) return false;
    const before = box.scrollTop;
    box.focus({ preventScroll: true });
    box.scrollTop += down;
    return box.scrollTop !== before;
  };
  /** Reads on: first down the sheet, then to the next page. */
  const leaf = (by: number) => {
    const box = roll();
    // Without what lies over its lower end.
    const covered = box ? parseFloat(getComputedStyle(box).scrollPaddingBottom) || 0 : 0;
    const height = (box?.clientHeight ?? 0) - covered;
    if (!scroll(by * height * 0.88) && pages) turn(by);
  };
  const side = (event: KeyboardEvent, by: number) => {
    const box = sideways(event.target);
    if (box) box.scrollLeft += by * 60;
    else if (pages) leaf(by);
  };
  useKeys({
    ArrowRight: (event) => side(event, 1),
    ArrowLeft: (event) => side(event, -1),
    ArrowDown: () => scroll(48),
    ArrowUp: () => scroll(-48),
    PageDown: () => leaf(1),
    PageUp: () => leaf(-1),
    Home: () => (pages ? toEnd(false) : scroll(-1e9)),
    End: () => (pages ? toEnd(true) : scroll(1e9)),
  });

  return { leaf, on: { onWheel, onTouchStart, onTouchEnd } };
}
