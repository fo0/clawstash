import { useCallback, useEffect, useRef, useState } from 'react';
import { bindHtmlPreviewCopy } from './html-preview-copy';

/** Floor for the preview while its document has not reported a height yet. */
export const HTML_PREVIEW_MIN_HEIGHT = 200;

/**
 * Growth-loop guard. A document whose height follows the iframe's own height
 * (`min-height: 100vh` plus a margin, say) grows every time we grow the
 * iframe; this many grows inside the window means we are feeding it and stop
 * observing — the last height stays.
 */
const GROW_LOOP_LIMIT = 8;
const GROW_LOOP_WINDOW_MS = 1000;

interface Props {
  srcDoc: string;
  title: string;
  /** While maximized the CSS fills the dialog box; the measured height is not applied. */
  maximized: boolean;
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
export default function HtmlPreview({ srcDoc, title, maximized }: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const heightRef = useRef<number | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const unbindCopyRef = useRef<(() => void) | null>(null);
  const growsRef = useRef<number[]>([]);

  const measure = useCallback(() => {
    const doc = iframeRef.current?.contentDocument;
    const root = doc?.documentElement;
    if (!root) return;
    // `scrollHeight` never drops below the iframe's current height, so on its
    // own the preview could grow but never shrink (narrower text, a smaller
    // image). Use it while the content overflows; otherwise the root box's own
    // height — the root is a block formatting context, so that includes the
    // body's margins.
    const overflowing = root.scrollHeight > root.clientHeight;
    const content = overflowing ? root.scrollHeight : root.getBoundingClientRect().height;
    const next = Math.max(HTML_PREVIEW_MIN_HEIGHT, Math.ceil(content));
    const prev = heightRef.current;
    if (prev === next) return;
    if (prev !== null && next > prev) {
      const now = Date.now();
      const recent = growsRef.current.filter((t) => now - t < GROW_LOOP_WINDOW_MS);
      recent.push(now);
      growsRef.current = recent;
      if (recent.length > GROW_LOOP_LIMIT) {
        observerRef.current?.disconnect();
        return;
      }
    }
    heightRef.current = next;
    setHeight(next);
  }, []);

  const handleLoad = useCallback(() => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    unbindCopyRef.current?.();
    unbindCopyRef.current = null;
    const frame = iframeRef.current;
    const doc = frame?.contentDocument;
    if (frame && doc?.URL.split('#', 1)[0] === 'about:srcdoc') {
      unbindCopyRef.current = bindHtmlPreviewCopy(
        doc,
        () => frame.isConnected && frame.contentDocument === doc && frame.srcdoc === srcDoc,
      );
    }
    growsRef.current = [];
    measure();
    const body = doc?.body;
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
      style={!maximized && height !== null ? { height: `${height}px` } : undefined}
    />
  );
}
