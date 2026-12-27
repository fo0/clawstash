import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { getHere, noteFocus, notedElement, placeHere } from './nav';
import { markShown } from './shown';
import { useHere } from './useRoute';

interface Props {
  /** Short name of what is shown: the heading for screen readers and the window title. */
  title: string;
  /** False while there is nothing to scroll to yet. An error is ready too. */
  ready?: boolean;
  className?: string;
  children: ReactNode;
}

/** Marks the field a reader may be typing in while screens change under it. */
export const SEARCH_FIELD = 'search-field';
const typing = () => document.activeElement?.id === SEARCH_FIELD;
/** The visit the reader went into the field at. */
let wentIn = -1;
export const enterField = () => void (wentIn = getHere().visit);
/**
 * Not taken from somebody who is searching, or who went into the field while
 * the screen was still on its way. Enter in it opens a hit and gives it away.
 */
const inUse = () => typing() && (getHere().route.screen === 'search' || wentIn === getHere().visit);

/** The visit whose heading has had the focus: another part of the same screen does not take it again. */
let greeted = -1;

/** A long list needs a few frames until it is as long as it was. */
const FRAMES = 12;

/**
 * Puts the reader where they were (back) or at the top (go). Somebody who types
 * in the search field keeps it, and the first load of the page moves nothing.
 */
function settle(heading: HTMLElement | null): void {
  const { how, visit } = getHere();
  // Another view of the same visit: the reader is where they are.
  if (greeted === visit) return;
  const place = how === 'go' ? null : placeHere();
  const key = how === 'back' ? place?.focus : '';
  const top = () => heading?.focus({ preventScroll: true });
  if (how === 'go' && !inUse()) top();
  greeted = visit;
  if (!place) {
    if (how === 'back' && !typing()) top();
    return;
  }
  const attempt = (left: number) => {
    if (getHere().visit !== visit) return;
    let missing = false;
    for (const box of document.querySelectorAll<HTMLElement>('[data-scroll]')) {
      const y = place.scroll[box.dataset.scroll ?? ''] ?? 0;
      if (Math.abs(box.scrollTop - y) > 1) box.scrollTop = y;
      if (Math.abs(box.scrollTop - y) > 1) missing = true;
    }
    const target = key ? notedElement(key) : null;
    if (key && !target) missing = true;
    if (target && !typing()) {
      target.focus({ preventScroll: true });
      noteFocus(target);
    }
    if (missing && left > 0) requestAnimationFrame(() => attempt(left - 1));
    else if (how === 'back' && !target && !typing()) top();
  };
  attempt(FRAMES);
}

/**
 * The frame of every screen: landmark, heading, window title, the way back.
 *
 *     <Screen title={stash.name} ready={!!stash} className="sp-screen">
 *       <div className="sp-list t-scroll" data-scroll="list">
 *         <Link to={…} data-key={id}>…</Link>
 *
 * Every box that scrolls gets a `data-scroll` name of its own, everything that
 * opens another screen a `data-key` (`Link` brings one). The rest is done here.
 */
export function Screen({ title, ready = true, className, children }: Props) {
  const { how, visit } = useHere();
  const heading = useRef<HTMLHeadingElement>(null);
  const settled = useRef(-1);
  useLayoutEffect(() => {
    document.title = title ? `${title} · ClawStash` : 'ClawStash';
  }, [title]);
  useLayoutEffect(() => {
    // Forward the heading is there at once; the way back needs the data.
    if ((!ready && how !== 'go') || settled.current === visit) return;
    settled.current = visit;
    settle(heading.current);
  }, [how, ready, visit]);
  useEffect(() => {
    if (ready) markShown();
  }, [ready]);
  return (
    <main id="main" className={`ap-screen ${className ?? ''}`}>
      <h1 ref={heading} className="t-hide" tabIndex={-1}>
        {title}
      </h1>
      {children}
    </main>
  );
}
