import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { BELOW } from './layout';

/** So long the band stays once it is all there and nobody wants anything of it. */
export const STAY_MS = 3000;
/** The page is painted without it first, so that it fades in. */
const FIRST_MS = 100;
/** So far one way, in pixels: less is a finger that trembles. */
const FAR = 24;
/** So far up it is all there again, about three notches of a wheel. */
const FULL = 300;
/** Starts slowly, so the first notch is only a hint. */
const CURVE = 1.9;
/** From here on it takes clicks, and a rest completes it; below, a rest takes it away again. */
const HALF = 0.5;
const PAUSE_MS = 400;
/** So long after a wheel, a finger or a key what scrolls is the reader. */
const READ_MS = 500;
/** The same after a scroll the same way, for one that runs on by itself. */
const RUN_MS = 150;
/**
 * The lowest strip of the window: the pointer there asks for the band. Pages that turn
 * cannot be scrolled up from under it, so there it is only what they leave free.
 */
const STRIP = 60;
const PAGES = ".sp-view[data-mode='pages']";
/** So near its end nothing goes: it would come back at once. */
const NEAR = 120;
/** A line of a wheel that counts in lines. */
const LINE = 16;

const BOXES =
  ".sp-view[data-mode='roll'], .sp-view[data-mode='pages'] [data-part], .sd-source, .sv-scroll, .sv-list";
const BAND = '.sp-band';
/** How much of it is there, 0 to 1. As a number the browser moves between two values itself. */
const THERE = '--sp-there';
try {
  CSS.registerProperty({ name: THERE, syntax: '<number>', inherits: true, initialValue: '0' });
} catch {
  // Registered before, or not known here: then it steps.
}
const KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

/** The wheel over the band is meant for what lies below it. */
function passOn(event: WheelEvent): void {
  if (event.ctrlKey) return;
  const under = document
    .elementsFromPoint(event.clientX, event.clientY)
    .find((it) => !it.closest(BAND));
  // It turns the pages of Split; the browser scrolls only for a wheel of its own.
  if (!under?.dispatchEvent(new WheelEvent('wheel', event))) return;
  const unit = [1, LINE, innerHeight][event.deltaMode];
  // The list of the files lies below it too.
  const box = under.closest(`${BOXES}, .sp-list`);
  box?.scrollBy(event.deltaX * unit, event.deltaY * unit);
}

/**
 * Lets the band over the lower end of an open stash come and go. It fades in
 * once when a stash is opened, and each time it is all there it stays for
 * `STAY_MS`, longer only under the mouse or with the focus one sees. Reading
 * down or a press into the text takes it away at once. On the way up it comes
 * back little by little, as far as the reader scrolls; at an end of the text, or
 * when they go there with the focus or the pointer, at once. What the app scrolls
 * itself, to a file or a line, does not count.
 *
 * It lies over the text (`edges.css`), so nothing moves and nothing is laid out
 * anew: what changes is `--sp-there` on the band, not on the screen, where every
 * line of the text would inherit it, and `data-band` on the screen while it
 * takes clicks. `active` once there is a band with something in it, `id` names
 * the stash: another tab, file or view does not bring it up again.
 */
export function useAway(sheet: RefObject<HTMLElement | null>, active: boolean, id: string): void {
  const greeted = useRef('');
  // Before the paint: the band of another stash is not there at first.
  useLayoutEffect(() => {
    const screen = sheet.current?.parentElement;
    if (!active || !screen) return;
    /** Until then the reader scrolls. */
    let until = 0;
    const tops = new WeakMap<HTMLElement, number>();
    for (const box of screen.querySelectorAll<HTMLElement>(BOXES)) tops.set(box, box.scrollTop);
    /** Scrolled one way without a turn. */
    let way = 0;
    /** The last scroll without a sign of the reader, and which way it went. */
    let ran = { at: -Infinity, by: 0 };

    const reads = (ms: number) => void (until = Math.max(until, performance.now() + ms));
    const rests = () => void (until = 0);
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    /** Not all there, and so far up again since; a rest does not lose the way. */
    let gone = true;
    let up = 0;
    let there = 0;
    let pause = 0;
    let stay = 0;
    /** The mouse is over it. Not `:hover`, which a tap leaves behind. */
    let over = false;
    /** Where the mouse was: what comes and goes under one that rests is no move. */
    let mouse = '';
    /** The mouse marks text: the band below it would be marked too, and all up to it. */
    let marks = false;

    const set = (next: number) => {
      if (next === there) return;
      there = next;
      screen.querySelector<HTMLElement>(BAND)?.style.setProperty(THERE, next.toFixed(3));
      if (next < HALF) delete screen.dataset.band;
      else screen.dataset.band = '';
    };
    const turn = (away: boolean) => {
      clearTimeout(pause);
      clearTimeout(stay);
      gone = away;
      up = 0;
      set(away ? 0 : 1);
    };
    const back = () => {
      turn(false);
      stay = window.setTimeout(() => (over || document.hidden || !leave()) && back(), STAY_MS);
    };
    /** What held it is over: the time runs from here. */
    const again = () => void (gone || back());
    const rise = (by: number) => {
      up = Math.max(0, up - by);
      const part = Math.max(0, Math.min(1, (up - FAR) / (FULL - FAR))) ** CURVE;
      if (part === 1 || (calm && part >= HALF)) return back();
      if (!calm) set(part);
      clearTimeout(pause);
      pause = window.setTimeout(() => (part < HALF ? set(0) : back()), PAUSE_MS);
    };
    /** Not from under the focus one sees. */
    const leave = (): boolean => {
      const { activeElement: at } = document;
      if (at instanceof HTMLElement && at.closest(BAND)) {
        if (at.matches(':focus-visible')) return false;
        // Else the next key would press a button that is gone.
        at.blur();
      }
      turn(true);
      return true;
    };

    const onScroll = ({ target }: Event) => {
      const at = target as HTMLElement;
      if (!at.matches(BOXES)) return;
      const y = at.scrollTop;
      const by = y - (tops.get(at) ?? 0);
      tops.set(at, y);
      if (by === 0 || marks) return;
      const left = at.scrollHeight - at.clientHeight - y;
      const end = y < 1 || left < 2;
      // Over a page in a frame the wheel and the finger are told to that page only. A
      // finger does not hover: there step after step upward, or to an end, is the
      // reader, one jump the app.
      const now = performance.now();
      const run = now - ran.at < RUN_MS && by * ran.by > 0 && (by < 0 || end);
      if (now >= until && !run && !at.querySelector('iframe:hover')) {
        way = 0;
        ran = { at: now, by };
        return;
      }
      reads(RUN_MS);
      if (end) {
        way = 0;
        return back();
      }
      way = way * by > 0 ? way + by : by;
      if (way > FAR) {
        if (gone || left > NEAR) leave();
      } else if (gone) rise(by);
    };
    const onPress = (event: PointerEvent) => {
      rests();
      const { target, button, offsetX, pointerType } = event;
      const at = target as HTMLElement;
      if (!sheet.current?.contains(at)) return;
      const isBar = at.matches(BOXES) && offsetX >= at.clientWidth;
      // The bar of the box, or the middle button: both scroll until the next press.
      if (isBar || (button === 1 && at.closest(BOXES))) until = Infinity;
      marks = !isBar && button === 0 && pointerType !== 'touch';
      // Also one that is on its way up, or held by the focus that this press takes from it.
      if (marks) turn(true);
      else if (!gone) leave();
    };
    const onLift = () => void (marks = false);
    const isLow = (y: number) => innerHeight - y < (screen.querySelector(PAGES) ? BELOW : STRIP);
    /** Not when the finger goes down: its click would land on what comes up under it. */
    const onClick = ({ detail, clientY }: MouseEvent) => {
      rests();
      if (detail > 0 && isLow(clientY)) back();
    };
    const onPoint = ({ pointerType, clientX, clientY, buttons }: PointerEvent) => {
      const at = `${clientX} ${clientY}`;
      if (pointerType === 'touch' || at === mouse || buttons) return;
      mouse = at;
      marks = false;
      if (isLow(clientY)) back();
    };
    const onOver = ({ type, target, pointerType }: PointerEvent) => {
      if (!(target as Element).closest(BAND)) return;
      over = type === 'pointerover' && pointerType !== 'touch';
      again();
    };
    const onKey = ({ key }: KeyboardEvent) => {
      rests();
      if (KEYS.has(key)) reads(READ_MS);
    };
    const onFocus = ({ type, target }: FocusEvent) => {
      if (!(target as Element).closest(BAND)) return;
      if (type === 'focusin') back();
      else again();
    };
    const onWheel = (event: Event) => {
      rests();
      reads(READ_MS);
      if (event instanceof WheelEvent && (event.target as Element).closest(BAND)) passOn(event);
    };

    const stop = new AbortController();
    const seen = { capture: true, passive: true, signal: stop.signal };
    screen.addEventListener('scroll', onScroll, seen);
    screen.addEventListener('wheel', onWheel, seen);
    screen.addEventListener('touchmove', onWheel, seen);
    screen.addEventListener('pointerdown', onPress, seen);
    screen.addEventListener('pointermove', onPoint, seen);
    screen.addEventListener('pointerover', onOver, seen);
    screen.addEventListener('pointerout', onOver, seen);
    screen.addEventListener('focusin', onFocus, seen);
    screen.addEventListener('focusout', onFocus, seen);
    window.addEventListener('pointerup', onLift, seen);
    window.addEventListener('pointercancel', onLift, seen);
    // A click is a wish to go somewhere, also one by the space bar.
    window.addEventListener('click', onClick, seen);
    window.addEventListener('keydown', onKey, seen);
    // A new size lays the text out anew.
    window.addEventListener('resize', rests, seen);
    document.addEventListener('visibilitychange', again, seen);

    const greet = () => {
      greeted.current = id;
      back();
    };
    const first = greeted.current === id ? 0 : window.setTimeout(greet, FIRST_MS);
    return () => {
      stop.abort();
      clearTimeout(first);
      turn(true);
    };
  }, [sheet, active, id]);
}

/** So long after a scroll its bar is still to be seen. */
const REST_MS = 700;

/** Marks a box while it scrolls: its bar shows then, also without the pointer (`edges.css`). */
export function useScrolls(sheet: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const element = sheet.current;
    if (!active || !element) return;
    const timers = new Map<HTMLElement, number>();
    const onScroll = ({ target }: Event) => {
      const box = target as HTMLElement;
      clearTimeout(timers.get(box));
      box.dataset.scrolls = '';
      const end = () => {
        timers.delete(box);
        delete box.dataset.scrolls;
      };
      timers.set(box, window.setTimeout(end, REST_MS));
    };
    element.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      element.removeEventListener('scroll', onScroll, { capture: true });
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [sheet, active]);
}
