import { useEffect, type RefObject } from 'react';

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
/** The same after a scroll of theirs, for one that runs on by itself. */
const RUN_MS = 150;
/** The lowest strip of the window: the pointer there asks for what is gone. */
const STRIP = 60;
/** So near its end nothing goes: it would come back at once. */
const NEAR = 120;
/** So long after a scroll its bar is still to be seen. */
const REST_MS = 700;

const BOXES = ".sp-view[data-mode='roll'], .sd-source, .sv-scroll";
const EDGE = '.sp-foot, .sp-band';
const OPEN = ':is(.sp-foot, .sp-band) [aria-expanded="true"]';
/** How much of the edge is there, 0 to 1. As a number the browser moves between two values itself. */
const THERE = '--sp-there';
try {
  CSS.registerProperty({ name: THERE, syntax: '<number>', inherits: true, initialValue: '1' });
} catch {
  // Registered before, or not known here: then it steps.
}
const KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

/**
 * Takes the lower edge of an open stash, the foot of the tab and the band,
 * away while the reader scrolls down. On the way up it comes back little by
 * little, as far as they scroll; at an end of the text, or when they go there
 * with the focus or the pointer, at once. Both lie over the text (`edges.css`),
 * so nothing moves and nothing is laid out anew: what changes is `--sp-there`
 * on the two, not on the screen, where every line of the text would inherit it,
 * and `data-away` on the screen while they take no click. What the app scrolls itself,
 * to a file or a line, does not count. `goal` names what is shown: another one
 * starts with the edge there.
 */
export function useAway(sheet: RefObject<HTMLElement | null>, active: boolean, goal: string): void {
  useEffect(() => {
    const screen = sheet.current?.parentElement;
    if (!active || !screen) return;
    /** Until then the reader scrolls. */
    let until = 0;
    let box: HTMLElement | null = screen.querySelector<HTMLElement>(BOXES);
    let y = box?.scrollTop ?? 0;
    /** Scrolled one way without a turn. */
    let way = 0;
    /** When it last went up without a sign of the reader. */
    let rose = -Infinity;

    const reads = (ms: number) => void (until = Math.max(until, performance.now() + ms));
    const rests = () => void (until = 0);
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    /** Not all there, and so far up again since; a rest does not lose the way. */
    let gone = false;
    let up = 0;
    let there = 1;
    let pause = 0;

    const set = (next: number) => {
      if (next === there) return;
      there = next;
      for (const it of screen.querySelectorAll<HTMLElement>(EDGE)) {
        it.style.setProperty(THERE, next.toFixed(3));
      }
      if (next < HALF) screen.dataset.away = '';
      else delete screen.dataset.away;
    };
    const turn = (away: boolean) => {
      clearTimeout(pause);
      gone = away;
      up = 0;
      set(away ? 0 : 1);
    };
    const back = () => turn(false);
    const rise = (by: number) => {
      up = Math.max(0, up - by);
      const part = Math.max(0, Math.min(1, (up - FAR) / (FULL - FAR))) ** CURVE;
      if (part === 1 || (calm && part >= HALF)) return back();
      if (!calm) set(part);
      clearTimeout(pause);
      pause = window.setTimeout(() => (part < HALF ? set(0) : back()), PAUSE_MS);
    };
    const focused = () => {
      const { activeElement: at } = document;
      return !!at?.closest(EDGE) && at.matches(':focus-visible');
    };
    /** Not under an open menu, and not from under the focus one sees. */
    const leave = () => {
      if (focused() || screen.querySelector(OPEN)) return;
      const { activeElement: at } = document;
      // Else the next key would press a button that is gone.
      if (at instanceof HTMLElement && at.closest(EDGE)) at.blur();
      turn(true);
    };

    const onScroll = ({ target }: Event) => {
      const at = target as HTMLElement;
      if (!at.matches(BOXES)) return;
      const by = at.scrollTop - (at === box ? y : 0);
      [box, y] = [at, at.scrollTop];
      if (by === 0) return;
      const left = at.scrollHeight - at.clientHeight - y;
      if (y < 1 || left < 2) {
        way = 0;
        return back();
      }
      // Over a page in a frame the wheel and the finger are told to that page only. A
      // finger does not hover: there step after step upward is the reader, one jump the app.
      const now = performance.now();
      const own = now < until || (by < 0 && now - rose < RUN_MS);
      if (!own && !at.querySelector('iframe:hover')) {
        way = 0;
        if (by < 0) rose = now;
        return;
      }
      reads(RUN_MS);
      way = way * by > 0 ? way + by : by;
      if (way > FAR) {
        if (gone || left > NEAR) leave();
      } else if (gone) rise(by);
    };
    const onPress = (event: PointerEvent) => {
      rests();
      const { target, button, offsetX } = event;
      const at = target as HTMLElement;
      // The bar of the box, or the middle button: both scroll until the next press.
      if (at.matches(BOXES) && offsetX >= at.clientWidth) until = Infinity;
      else if (button === 1 && at.closest(BOXES)) until = Infinity;
      onPoint(event);
    };
    /** Not when the finger goes down: its click would land on what comes up under it. */
    const onClick = ({ detail, clientY }: MouseEvent) => {
      rests();
      if (detail > 0 && innerHeight - clientY < STRIP) back();
    };
    const onPoint = ({ pointerType, clientY }: PointerEvent) => {
      if (pointerType === 'touch') return;
      if (innerHeight - clientY < STRIP) back();
    };
    const onKey = ({ key }: KeyboardEvent) => {
      rests();
      if (KEYS.has(key)) reads(READ_MS);
    };
    const onFocus = ({ target }: FocusEvent) => {
      if ((target as Element).closest(EDGE)) back();
    };
    const onWheel = () => {
      rests();
      reads(READ_MS);
    };

    const stop = new AbortController();
    const seen = { capture: true, passive: true, signal: stop.signal };
    screen.addEventListener('scroll', onScroll, seen);
    screen.addEventListener('wheel', onWheel, seen);
    screen.addEventListener('touchmove', onWheel, seen);
    screen.addEventListener('pointerdown', onPress, seen);
    screen.addEventListener('pointermove', onPoint, seen);
    screen.addEventListener('focusin', onFocus, seen);
    // A click is a wish to go somewhere, also one by the space bar.
    window.addEventListener('click', onClick, seen);
    window.addEventListener('keydown', onKey, seen);
    // A new size lays the text out anew.
    window.addEventListener('resize', rests, seen);
    return () => {
      stop.abort();
      back();
    };
  }, [sheet, active, goal]);
}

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
