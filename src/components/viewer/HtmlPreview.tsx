import { useCallback, useEffect, useRef, useState } from 'react';
import { partOf } from './framed';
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
  const [height, setHeight] = useState<number | null>(null);
  const heightRef = useRef<number | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const unbindCopyRef = useRef<(() => void) | null>(null);
  const growsRef = useRef<number[]>([]);
  /** Width the height was worked out for. */
  const widthRef = useRef(0);
  /** The document is as high as the iframe or higher (`min-height: 100vh`). */
  const followsRef = useRef(false);
  /** What the document itself says about scrolling down. */
  const overflowRef = useRef('');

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
    setHeight(next);
    return true;
  }, []);

  /**
   * Works the height out from the floor up, so that what follows the height of
   * the iframe does not count its old one. All before the next paint; the
   * parent keeps its height meanwhile, or what scrolls around it would jump.
   */
  const fit = useCallback(
    (frame: HTMLIFrameElement, root: HTMLElement) => {
      const { parentElement: parent, style } = frame;
      const [old, held] = [style.height, parent?.style.minHeight ?? ''];
      if (parent) parent.style.minHeight = `${parent.offsetHeight}px`;
      style.minHeight = '0';
      style.height = `${HTML_PREVIEW_MIN_HEIGHT}px`;
      const content = heightOf(root);
      style.height = `${content}px`;
      const then = heightOf(root);
      followsRef.current = then > content;
      // It sticks out by the same however high the iframe gets: a margin, no
      // content. Without this the wheel would stop there and not move the page.
      style.height = `${then}px`;
      const blank = followsRef.current && heightOf(root) - then === then - content;
      root.style.overflowY = blank ? 'hidden' : overflowRef.current;
      const next = Math.min(content, then);
      style.height = apply(next) ? `${next}px` : old;
      style.minHeight = '';
      if (parent) parent.style.minHeight = held;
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
      return fit(frame, root);
    }
    const next = heightOf(root);
    if (next !== heightRef.current) apply(next);
  }, [apply, fit]);

  const handleLoad = useCallback(() => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    unbindCopyRef.current?.();
    unbindCopyRef.current = null;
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
    const body = doc && partOf(doc, 'body');
    if (body && typeof ResizeObserver === 'function') {
      // Late layout changes: web fonts, images without dimensions, and the
      // reflow when the viewer's width changes.
      const observer = new ResizeObserver(() => measure());
      observer.observe(body);
      observerRef.current = observer;
    }
  }, [measure, srcDoc]);

  useEffect(
    () => () => {
      observerRef.current?.disconnect();
      unbindCopyRef.current?.();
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
      style={height !== null ? { height: `${height}px` } : undefined}
    />
  );
}
