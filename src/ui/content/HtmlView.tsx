import { useCallback, useEffect, useMemo, useRef } from 'react';
import { partOf } from '../../components/viewer/framed';
import HtmlPreview from '../../components/viewer/HtmlPreview';
import { buildHtmlPreview } from '../../utils/html-preview';
import { patternsOf } from '../shared/words';
import { hitsIn, HIT_CLASS } from './marks';

/** What a page without a look of its own is laid out with. It is as wide as its place. */
const PAPER =
  'body{background:#fbfaf8;color:#1b1a18;font:15px/1.6 system-ui,sans-serif;padding:26px 30px;margin:0;box-sizing:border-box;overflow-wrap:break-word}' +
  'body>:first-child{margin-top:0}h1{font-size:26px;line-height:1.2}h2{font-size:18px}h3{font-size:15px}' +
  'a{color:inherit}img,video,svg,canvas{max-width:100%;height:auto}' +
  'code{background:#efede8;border-radius:4px;padding:.12em .38em}pre{background:#efede8;border-radius:6px;padding:12px 14px;overflow-x:auto}pre code{padding:0}' +
  'table{border-collapse:collapse}td,th{border-bottom:1px solid #dcd9d2;padding:7px 22px 7px 0;text-align:left;vertical-align:baseline}';
const LIGHT_PAPER = `<style>:root{color-scheme:light}${PAPER}</style>`;
/** The frame has the theme of the app, and its page hears of it as `prefers-color-scheme`. */
const THEMED_PAPER =
  `<style>:root{color-scheme:light dark}${PAPER}` +
  '@media (prefers-color-scheme:dark){body{background:#21201e;color:#f4f3f0}code,pre{background:#2c2b29}td,th{border-color:#3e3d3a}}</style>';
/** Colours of its own, so that a hit can be read on a dark page and on a light one. */
const MARK_STYLE = `::highlight(${HIT_CLASS}){background:#ffd54a;color:#141413}`;

const DOCUMENT_RE = /^\s*(<!doctype|<html[\s>])/i;
/** These run over files of up to 10 MB: every open end has a bound or stops at the next tag. */
const STYLED_RE = /<style[\s>]|<link[^<>]+stylesheet|\sstyle\s*=/i;
const COLOURED_RE = /\sbgcolor\s*=|<font[\s>]|<svg[\s>]/i;
/**
 * Names a dark look, in CSS or as a `<meta>`; prose about it does not count. Nor does
 * `color-scheme: light` alone: that page wants its paper white.
 */
const DARK_RE = new RegExp(
  [
    /\(\s*prefers-color-scheme\s*:/,
    /light-dark\(/,
    /color-scheme\s*:[^;}<>]{0,80}dark/,
    /name\s*=\s*["']?color-scheme\b[^<>]{0,80}dark/,
    /content\s*=[^<>]{0,80}dark[^<>]{0,80}color-scheme/,
  ]
    .map(({ source }) => source)
    .join('|'),
  'i',
);

/** By its name, or by its start: `<svg` or its doctype, after an XML prolog and comments. */
function isSvg(name: string, content: string): boolean {
  if (/\.svg$/i.test(name)) return true;
  let rest = content.trimStart();
  while (rest.startsWith('<?') || rest.startsWith('<!--')) {
    const close = rest.startsWith('<?') ? '?>' : '-->';
    const end = rest.indexOf(close);
    if (end < 0) return false;
    rest = rest.slice(end + close.length).trimStart();
  }
  return /^(<!doctype\s+svg|<svg)[\s>[]/i.test(rest);
}

/**
 * The page of the frame. A document with a style of its own stays as it is. All
 * else lies on paper, which follows the theme unless the content was drawn for
 * white: an SVG, or colours without a word about a dark look. `light` then keeps
 * the whole frame light, so a linked stylesheet is not asked for its dark rules.
 */
function pageOf(name: string, content: string): { srcDoc: string; light: boolean } {
  const svg = isSvg(name, content);
  const full = !svg && DOCUMENT_RE.test(content);
  const styled = STYLED_RE.test(content);
  if (full && styled) return { srcDoc: buildHtmlPreview(content), light: false };
  const light = svg || ((styled || COLOURED_RE.test(content)) && !DARK_RE.test(content));
  const paper = light ? LIGHT_PAPER : THEMED_PAPER;
  if (!full) {
    const page = `<!DOCTYPE html><html><head>${paper}</head><body>${content}</body></html>`;
    return { srcDoc: buildHtmlPreview(page), light };
  }
  const start = /^\s*(?:<!doctype[^>]*>\s*)?(?:<html[^>]*>\s*)?(?:<head[^>]*>)?/i;
  return { srcDoc: buildHtmlPreview(content.replace(start, (m) => m + paper)), light };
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
  const { srcDoc, light } = useMemo(() => pageOf(name, text), [name, text]);
  const mark = useCallback(() => markFrame(ref.current?.querySelector('iframe'), words), [words]);
  useEffect(mark, [mark]);
  // `load` does not bubble, but it can be caught on its way down.
  return (
    <div className={light ? 'in-page in-page-light' : 'in-page'} ref={ref} onLoadCapture={mark}>
      <HtmlPreview srcDoc={srcDoc} title={`Preview of ${name}`} />
    </div>
  );
}
