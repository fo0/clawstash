import { useCallback, useEffect, useMemo, useRef } from 'react';
import { partOf } from '../../components/viewer/framed';
import HtmlPreview from '../../components/viewer/HtmlPreview';
import { buildHtmlPreview } from '../../utils/html-preview';
import { patternsOf } from '../shared/words';
import { hitsIn, HIT_CLASS } from './marks';

/** White paper in both themes: a report brings its own colours, made for paper. */
const PAPER =
  'body{background:#fbfaf8;color:#1b1a18;font:15px/1.6 system-ui,sans-serif;padding:26px 30px;margin:0;max-width:860px;box-sizing:border-box;overflow-wrap:break-word}' +
  'body>:first-child{margin-top:0}h1{font-size:26px;line-height:1.2}h2{font-size:18px}h3{font-size:15px}' +
  'a{color:inherit}img,video,svg,canvas{max-width:100%;height:auto}' +
  'code{background:#efede8;border-radius:4px;padding:.12em .38em}pre{background:#efede8;border-radius:6px;padding:12px 14px;overflow-x:auto}pre code{padding:0}' +
  'table{border-collapse:collapse}td,th{border-bottom:1px solid #dcd9d2;padding:7px 22px 7px 0;text-align:left;vertical-align:baseline}';
const MARK_STYLE = `::highlight(${HIT_CLASS}){background:#1b1a18;color:#fff}`;

const STYLED_RE = /<style[\s>]|<link[^>]+stylesheet|\sstyle\s*=/i;

/** A fragment, and a document that brings no style at all, becomes a sheet of paper. */
function documentOf(content: string): string {
  const style = `<style>${PAPER}</style>`;
  if (!/^\s*(<!doctype|<html[\s>])/i.test(content)) {
    return buildHtmlPreview(
      `<!DOCTYPE html><html><head>${style}</head><body>${content}</body></html>`,
    );
  }
  if (STYLED_RE.test(content)) return buildHtmlPreview(content);
  const start = /^\s*(?:<!doctype[^>]*>\s*)?(?:<html[^>]*>\s*)?(?:<head[^>]*>)?/i;
  return buildHtmlPreview(content.replace(start, (m) => m + style));
}

type FrameWindow = Window & typeof globalThis;

const styled = new WeakSet<Document>();

/**
 * Colour the hits inside the framed document. The CSS highlight registry
 * paints ranges without a change to the document, and no script runs in the
 * frame: its sandbox stays as `HtmlPreview` sets it.
 */
function markFrame(frame: HTMLIFrameElement | null | undefined, words: string | undefined): void {
  const doc = frame?.contentDocument;
  const win = frame?.contentWindow as FrameWindow | null | undefined;
  const body = doc && partOf(doc, 'body');
  if (!body || !win || !('highlights' in (win.CSS ?? {}))) return;
  win.CSS.highlights.delete(HIT_CLASS);
  const nodes: { node: Text; at: number }[] = [];
  let text = '';
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode as Text;
    // A form has the names of its fields for members too.
    if (Element.prototype.closest.call(node.parentElement, 'script, style')) continue;
    nodes.push({ node, at: text.length });
    text += node.data;
  }
  const pattern = patternsOf(words ?? '', 'text').find((p) => text.search(p) >= 0);
  if (!pattern) return;
  let k = 0;
  const point = (offset: number): [Text, number] => {
    while (k + 1 < nodes.length && nodes[k + 1].at < offset) k++;
    return [nodes[k].node, offset - nodes[k].at];
  };
  const ranges = hitsIn(text, pattern).map(([from, to]) => {
    const range = new win.Range();
    // One further than the start, so a hit never begins at the end of a node.
    const [first, inner] = point(from + 1);
    range.setStart(first, inner - 1);
    range.setEnd(...point(to));
    return range;
  });
  if (!styled.has(doc)) {
    styled.add(doc);
    const style = document.createElement('style');
    style.textContent = MARK_STYLE;
    partOf(doc, 'head')?.append(style);
  }
  win.CSS.highlights.set(HIT_CLASS, new win.Highlight(...ranges));
}

/** An HTML or SVG file as its page, in the sandboxed frame of `HtmlPreview`. */
export function HtmlView({ name, text, words }: { name: string; text: string; words?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const srcDoc = useMemo(() => documentOf(text), [text]);
  const mark = useCallback(() => markFrame(ref.current?.querySelector('iframe'), words), [words]);
  useEffect(mark, [mark]);
  // `load` does not bubble, but it can be caught on its way down.
  return (
    <div className="in-page" ref={ref} onLoadCapture={mark}>
      <HtmlPreview srcDoc={srcDoc} title={`Preview of ${name}`} />
    </div>
  );
}
