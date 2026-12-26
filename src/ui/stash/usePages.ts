import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { StashRoute } from '../app/route';
import { useHere } from '../app/useRoute';
import { useSize } from '../shared/useSize';
import { layOut, LOW, ROLL, rollOut, type Book } from './layout';
import { keepPlace, placeOf, type Place } from './place';
import { filesOn, pageOf, placeAt, show } from './spots';

/** While a file scrolls, its place is written down this often at most. */
const NOTE_MS = 150;
/** Texts that took too long to lay out; they scroll until they change. */
const slow = new Set<string>();

interface Options {
  route: StashRoute;
  phone: boolean;
  /** Names the content: another one is laid out anew. */
  version: string;
  /** Counts the wishes to go where the address says, also when it says the same again. */
  wish: number;
  /** Told of the file at the top of the page and of all that show on it. */
  onFront: (file: string, shown: readonly string[]) => void;
}

/**
 * Turns the mounted files into pages and keeps the reader at their place: the
 * place is a line, so a new size, a drawing that arrives or another font only
 * changes the number of its page.
 */
export function usePages({ route, phone, version, wish, onFront }: Options) {
  const [sizeRef, size] = useSize<HTMLDivElement>();
  const view = useRef<HTMLDivElement | null>(null);
  const [book, setBook] = useState<Book | null>(null);
  const [page, setPage] = useState(0);
  /** Counts what may have moved a heading: a new layout, a scroll. */
  const [moved, setMoved] = useState(0);
  const { visit } = useHere();

  // For handlers of the browser, which outlive a render.
  const now = useRef({
    book: ROLL,
    page: 0,
    place: null as Place | null,
    // The place is asked for, and the reader has not moved since: it holds while files arrive.
    asked: false,
    timer: 0,
    route,
    onFront,
  });
  useLayoutEffect(() => {
    now.current.route = route;
    now.current.onFront = onFront;
  });

  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      view.current = element;
      return sizeRef(element);
    },
    [sizeRef],
  );

  const settle = useCallback((next: number, place: Place | null) => {
    const it = now.current;
    it.page = next;
    setPage(next);
    if (place) {
      it.place = place;
      keepPlace(it.route, place);
    }
    if (!view.current || !it.place) return;
    const shown = it.book.mode === 'pages' ? filesOn(view.current, it.book, next) : [];
    it.onFront(it.place.file, shown);
  }, []);

  /** Goes to a line. A very long file draws it only once its page is near. */
  const open = useCallback(
    (place: Place) => {
      if (!view.current) return;
      now.current.asked = true;
      settle(show(view.current, now.current.book, place), place);
    },
    [settle],
  );

  const turnTo = useCallback(
    (next: number) => {
      const { book: it, page: from } = now.current;
      const to = Math.max(0, Math.min(it.pages - 1, next));
      if (!view.current || it.mode === 'roll' || to === from) return;
      now.current.asked = false;
      view.current.scrollLeft = to * it.turn;
      settle(to, placeAt(view.current, it, to));
    },
    [settle],
  );

  const low = !!size && size.height < LOW;
  const lay = useCallback(() => {
    if (!view.current) return;
    const it = now.current;
    const key = `${it.route.id} ${version}`;
    let next = phone || low || slow.has(key) ? rollOut(view.current) : layOut(view.current);
    if (next.slow) {
      slow.add(key);
      next = rollOut(view.current);
    }
    it.book = next;
    setBook(next);
    setMoved((n) => n + 1);
    if (it.place) settle(show(view.current, next, it.place), null);
  }, [phone, low, version, settle]);

  // Before the first paint, and again for a new size.
  useLayoutEffect(() => {
    if (size) lay();
  }, [size, lay]);

  // Where the address says, or where the reader was.
  const goal = `${visit} ${wish} ${route.file} ${route.line}`;
  const ready = book !== null;
  useLayoutEffect(() => {
    if (!ready) return;
    const { route: at } = now.current;
    open(placeOf(at) ?? { file: at.file, line: at.line });
  }, [ready, goal, open]);

  // Content that arrives later: the file itself, drawings, pictures, fonts.
  useEffect(() => {
    const element = view.current;
    if (!element) return;
    const watch = new MutationObserver((changes) => {
      const text = changes.some(({ target }) => {
        const part = (target as Element).closest<HTMLElement>('[data-part]');
        return !part || part.dataset.part === 'flow';
      });
      const { book: it, place, asked } = now.current;
      if (it.mode === 'pages' && text) lay();
      else if (place && asked) show(element, it, place);
      // What `lay` itself put in and took out is no news.
      watch.takeRecords();
    });
    watch.observe(element, { childList: true, subtree: true });
    element.addEventListener('load', lay, true);
    document.fonts?.addEventListener('loadingdone', lay);
    return () => {
      watch.disconnect();
      document.fonts?.removeEventListener('loadingdone', lay);
      element.removeEventListener('load', lay, true);
    };
  }, [lay]);

  /** The text scrolled, or the browser moved the window itself: a hit of its search, a focus. */
  const onScroll = useCallback(
    (target: EventTarget) => {
      const it = now.current;
      const element = view.current;
      if (!element) return;
      const inside = target !== element;
      if (inside && !(target as Element).matches?.("[data-part='long']")) return;
      if (it.book.mode === 'pages' && !inside) {
        if (Math.abs(element.scrollLeft - it.page * it.book.turn) > 1) {
          const middle = element.getBoundingClientRect().left + element.clientWidth / 2;
          const to = pageOf(element, it.book, middle);
          element.scrollLeft = to * it.book.turn;
          settle(to, placeAt(element, it.book, to));
        }
        return;
      }
      it.timer ||= window.setTimeout(() => {
        it.timer = 0;
        if (!view.current || (it.book.mode === 'pages') !== inside) return;
        const place = placeAt(view.current, it.book, it.page);
        if (place) settle(it.page, place);
        setMoved((n) => n + 1);
      }, NOTE_MS);
    },
    [settle],
  );

  useEffect(() => {
    const it = now.current;
    return () => clearTimeout(it.timer);
  }, []);

  /** Wheel, finger, key: from here on the page follows the reader, not the address. */
  const onMove = useCallback(() => void (now.current.asked = false), []);

  const onFocus = useCallback(
    (target: Element) => {
      const it = now.current;
      if (!view.current || it.book.mode === 'roll') return;
      const box = target.getClientRects()[0];
      if (box) turnTo(pageOf(view.current, it.book, box.left));
    },
    [turnTo],
  );

  return { ref, view, book, page, moved, open, turnTo, onScroll, onFocus, onMove };
}
