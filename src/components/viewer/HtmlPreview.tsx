import { useCallback, useEffect, useRef, useState } from 'react';
import { allIn, listen, parentOf, partOf } from './framed';
import { bindHtmlPreviewCopy } from './html-preview-copy';

/** Floor for the preview while its document has not reported a height yet. */
export const HTML_PREVIEW_MIN_HEIGHT = 200;

/**
 * Growth-loop guard, for a document that `fit` does not see through: this many
 * grows inside the window means we are feeding it, and the last height stays
 * until the preview gets another width.
 */
const GROW_LOOP_LIMIT = 8;
const GROW_LOOP_WINDOW_MS = 1000;

/**
 * Height the document asks for. `scrollHeight` never drops below the iframe's
 * current height, so on its own the preview could grow but never shrink
 * (narrower text, a smaller image). Use it while the content overflows;
 * otherwise the root box's own height — the root is a block formatting
 * context, so that includes the body's margins.
 */
function heightOf(root: HTMLElement): number {
  const overflowing = root.scrollHeight > root.clientHeight;
  const content = overflowing ? root.scrollHeight : root.getBoundingClientRect().height;
  return Math.max(HTML_PREVIEW_MIN_HEIGHT, Math.ceil(content));
}

/**
 * As high as the window has room, for a document that is made for one: a cover of
 * `100vh` with text below has no height of its own, as the cover grows with the
 * iframe. It scrolls in itself, as in a browser. `--in-room` is set by the page around.
 */
const WINDOW = 'var(--in-room, 70vh)';

/** Does text or a picture end below this line? What else sticks out is an empty margin. */
function readsBelow(doc: Document, line: number): boolean {
  const below = (it: Element | Range) => it.getBoundingClientRect().bottom > line + 1;
  if ([...allIn(doc, 'img, svg, canvas, video, iframe, object')].some(below)) return true;
  const texts = document.createTreeWalker(partOf(doc, 'documentElement'), NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  // From the end: there it is found soonest.
  while (texts.lastChild());
  for (let text: Node | null = texts.currentNode; text; text = texts.previousNode()) {
    if (text.nodeType !== Node.TEXT_NODE || !text.textContent?.trim()) continue;
    // What a closed <details> holds has a box all the same.
    if (Element.prototype.checkVisibility?.call(parentOf(text)) === false) continue;
    range.selectNodeContents(text);
    if (below(range)) return true;
  }
  return false;
}

interface Props {
  srcDoc: string;
  title: string;
}

/**
 * Preview of an HTML file, sized to its content like a rendered Markdown file
 * instead of a fixed box.
 *
 * Sandbox: `allow-same-origin` and nothing else. The parent needs the
 * iframe's document to measure it (`contentDocument` is null for an opaque
 * origin), and that is all the token grants here. Scripts stay disabled — no
 * `allow-scripts` — so the previewed page cannot run any code: no inline
 * `<script>`, no `on*` handlers, no `javascript:` URLs. Without script, being
 * same-origin gives the content no way to reach the parent, its storage or the
 * API; forms, popups and top-level navigation stay blocked by the remaining
 * sandbox flags. NEVER add `allow-scripts` next to `allow-same-origin`: the
 * combination lets the framed page remove its own sandbox.
 */
export default function HtmlPreview({ srcDoc, title }: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<string | null>(null);
  const heightRef = useRef<number | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const unbindCopyRef = useRef<(() => void) | null>(null);
  const unbindReadRef = useRef<(() => void) | null>(null);
  const growsRef = useRef<number[]>([]);
  /** Width the height was worked out for. */
  const widthRef = useRef(0);
  /** The document may be as high as the iframe or higher (`min-height: 100vh`). */
  const followsRef = useRef(false);
  /** What the document itself says about scrolling down. */
  const overflowRef = useRef('');
  /** Where the reader is in a document that scrolls in itself. */
  const readRef = useRef({ title: '', top: 0 });

  /** False: we are feeding a growth loop, and the height stays. */
  const apply = useCallback((next: number) => {
    const prev = heightRef.current;
    if (prev !== null && next > prev) {
      // Over the limit it stays over: only another width or document starts anew.
      if (growsRef.current.length > GROW_LOOP_LIMIT) return false;
      const now = Date.now();
      const recent = growsRef.current.filter((t) => now - t < GROW_LOOP_WINDOW_MS);
      recent.push(now);
      growsRef.current = recent;
      if (recent.length > GROW_LOOP_LIMIT) return false;
    }
    heightRef.current = next;
    setHeight(`${next}px`);
    return true;
  }, []);

  /**
   * Works the height out from the floor up, so that what follows the height of
   * the iframe does not count its old one. All before the next paint; the
   * parent keeps its height meanwhile, or what scrolls around it would jump.
   */
  const fit = useCallback(
    (frame: HTMLIFrameElement, doc: Document, root: HTMLElement) => {
      const { parentElement: parent, style } = frame;
      const [old, held] = [style.height, parent?.style.minHeight ?? ''];
      const scroller = partOf(doc, 'scrollingElement');
      const top = scroller?.scrollTop ?? 0;
      // At once, also where the document wants to glide: everything below is measured from its top.
      scroller?.scrollTo({ top: 0, behavior: 'instant' });
      if (parent) parent.style.minHeight = `${parent.offsetHeight}px`;
      const highIn = (height: number) => {
        style.height = `${height}px`;
        return heightOf(root);
      };
      style.minHeight = '0';
      root.style.overflowY = overflowRef.current;
      const first = highIn(HTML_PREVIEW_MIN_HEIGHT);
      const then = highIn(first);
      // One more is only the rounding of the two ways to measure.
      const sticks = then > first + 1;
      // At the floor it cannot be told: the document may be just as high as the iframe.
      followsRef.current = sticks || first === HTML_PREVIEW_MIN_HEIGHT;
      const cut = sticks && readsBelow(doc, first);
      if (cut && highIn(then) > then + 1) {
        growsRef.current = [];
        heightRef.current = null;
        setHeight(WINDOW);
        style.height = WINDOW;
      } else {
        // A picture of at most `80vh` has its full size by now, and the height is the next one.
        const next = cut || then === first + 1 ? then : Math.min(first, then);
        style.height = apply(next) ? `${next}px` : old;
        // Only a margin sticks out: without this the wheel would stop there and not move the page.
        if (sticks && !cut) root.style.overflowY = 'hidden';
      }
      style.minHeight = '';
      if (parent) parent.style.minHeight = held;
      scroller?.scrollTo({ top, behavior: 'instant' });
    },
    [apply],
  );

  const measure = useCallback(() => {
    const frame = iframeRef.current;
    const doc = frame?.contentDocument;
    const root = doc && partOf(doc, 'documentElement');
    if (!root) return;
    const wide = frame.clientWidth;
    if (wide !== widthRef.current) growsRef.current = [];
    if (wide !== widthRef.current || followsRef.current) {
      widthRef.current = wide;
      return fit(frame, doc, root);
    }
    const next = heightOf(root);
    if (next !== heightRef.current) apply(next);
  }, [apply, fit]);

  const handleLoad = useCallback(() => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    unbindCopyRef.current?.();
    unbindCopyRef.current = null;
    unbindReadRef.current?.();
    unbindReadRef.current = null;
    const frame = iframeRef.current;
    const doc = frame?.contentDocument;
    if (frame && doc && partOf(doc, 'URL').split('#', 1)[0] === 'about:srcdoc') {
      unbindCopyRef.current = bindHtmlPreviewCopy(
        doc,
        () => frame.isConnected && frame.contentDocument === doc && frame.srcdoc === srcDoc,
      );
    }
    growsRef.current = [];
    // Another document: worked out anew, whatever the one before it was like.
    followsRef.current = true;
    overflowRef.current = (doc && partOf(doc, 'documentElement')?.style.overflowY) || '';
    measure();
    const scroller = doc && partOf(doc, 'scrollingElement');
    if (doc && scroller) {
      // The same file, edited: the reader stays where they were in it.
      const { top } = readRef.current;
      if (top && readRef.current.title === title) scroller.scrollTo({ top, behavior: 'instant' });
      const note = () => (readRef.current = { title, top: scroller.scrollTop });
      note();
      unbindReadRef.current = listen(doc, 'scroll', note);
    }
    const body = doc && partOf(doc, 'body');
    if (body && typeof ResizeObserver === 'function') {
      // Late layout changes: web fonts, images without dimensions, and the
      // reflow when the viewer's width changes.
      const observer = new ResizeObserver(() => measure());
      // What is inside, too: a body of `height: 100%` stays as high when its text grows.
      for (const it of allIn(doc, 'body, body > *, body > * > *')) observer.observe(it);
      observerRef.current = observer;
    }
  }, [measure, srcDoc, title]);

  useEffect(
    () => () => {
      observerRef.current?.disconnect();
      unbindCopyRef.current?.();
      unbindReadRef.current?.();
    },
    [],
  );

  return (
    <iframe
      ref={iframeRef}
      className="file-rendered html-preview"
      sandbox="allow-same-origin"
      srcDoc={srcDoc}
      title={title}
      onLoad={handleLoad}
      style={height !== null ? { height } : undefined}
    />
  );
}
