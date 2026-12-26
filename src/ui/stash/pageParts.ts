import { blocksOf } from '../diff/blocks';
import { tokensOf } from './pageWords';

/** The blocks of a finished page: what they are, where they stand in the source, which belong together. */

const BLOCKS = new Set(
  'ADDRESS ARTICLE ASIDE BLOCKQUOTE CAPTION CENTER DD DETAILS DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL'.split(
    ' ',
  ),
);
export const HEADING = 'h1, h2, h3, h4, h5, h6';

export const isTable = (el: Element) => el.matches('table, .in-scroll');
export const isCode = (el: Element) => el.matches('pre, .code-block');
const hasBlocks = (el: Element) => [...el.children].some((it) => BLOCKS.has(it.tagName));
/** Holds words and no other blocks. */
export const isText = (el: Element) => !hasBlocks(el) && el.tagName !== 'HR' && !isCode(el);

/** First and last line of the source, both counted. */
export type Span = [from: number, to: number];

const spans = new WeakMap<Element, Span | null>();

/** The lines an element covers with all that is in it; null for HTML, which has none. */
export function spanOf(el: Element): Span | null {
  // Asked before anything of the other side is put into it, and often.
  const known = spans.get(el);
  if (known !== undefined) return known;
  const span = readSpan(el);
  spans.set(el, span);
  return span;
}
function readSpan(el: Element): Span | null {
  let [from, to] = [Infinity, 0];
  for (const it of [el, ...el.querySelectorAll('[data-line]')]) {
    const line = Number(it.getAttribute('data-line'));
    if (!line) continue;
    const end = Number(it.getAttribute('data-end') ?? line);
    // Below a head stands the line of dashes, around code its fence.
    const more = it.parentElement?.tagName === 'THEAD' ? 1 : isCode(it) ? 1 : 0;
    from = Math.min(from, isCode(it) ? line - 1 : line);
    to = Math.max(to, end + more);
  }
  return to ? [Math.max(from, 1), to] : null;
}
export const linesIn = (el: Element): number => {
  const span = spanOf(el);
  return span ? span[1] - span[0] + 1 : 1;
};

/**
 * Makes a sanitised page ready to be compared: words beside blocks get a box
 * of their own (the text of a list item above its list), every item of a
 * numbered list says its number, and no diagram is drawn: its source stands
 * there as code.
 */
export function settle(body: HTMLElement, source: readonly string[]): void {
  body.querySelectorAll('.heading-anchor').forEach((el) => el.remove());
  for (const el of body.querySelectorAll('.mermaid-placeholder')) {
    const line = Number(el.getAttribute('data-line'));
    const end = Number(el.getAttribute('data-end') ?? line);
    const pre = document.createElement('pre');
    if (line) {
      const code = document.createElement('code');
      code.textContent = source.slice(line, end - 1).join('\n');
      pre.append(code);
      pre.setAttribute('data-line', String(line + 1));
      pre.setAttribute('data-end', String(Math.max(end - 1, line + 1)));
    }
    el.replaceWith(pre);
  }
  for (const list of body.querySelectorAll('ol')) {
    let n = Number(list.getAttribute('start') ?? 1);
    for (const item of list.children) item.setAttribute('value', String(n++));
  }
  for (const el of [body, ...body.querySelectorAll('*')]) {
    const mixed = el === body || el.tagName === 'LI' || (BLOCKS.has(el.tagName) && hasBlocks(el));
    if (mixed && !isCode(el)) wrap(el);
  }
}

function wrap(box: Element): void {
  let own: HTMLElement | null = null;
  let line = Number(box.getAttribute('data-line'));
  const close = (before: Element | null) => {
    if (!own || !line) return;
    const next = before && spanOf(before);
    const end = next ? next[0] - 1 : Number(box.getAttribute('data-end') ?? line);
    own.setAttribute('data-line', String(line));
    if (end > line) own.setAttribute('data-end', String(end));
  };
  for (const node of [...box.childNodes]) {
    if (node instanceof Element && BLOCKS.has(node.tagName)) {
      close(node);
      own = null;
      line = 0;
    } else if (own) own.append(node);
    else if (node instanceof Text && !node.data.trim()) node.remove();
    else {
      own = document.createElement('div');
      node.replaceWith(own);
      own.append(node);
    }
  }
  close(null);
}

const SEEN = new Set('href src alt title align checked colspan rowspan type start'.split(' '));

/** What a reader sees of an element, as text: equal for two that look the same. */
export function keyOf(el: Element): string {
  let out = `<${el.tagName}`;
  for (const { name, value } of el.attributes) if (SEEN.has(name)) out += ` ${name}=${value}`;
  out += '>';
  for (const node of el.childNodes) {
    if (node instanceof Text) out += node.data;
    else if (node instanceof Element && node.tagName !== 'BUTTON') out += keyOf(node);
  }
  return `${out}</>`;
}

// === Which belong together ===

/** Words of a block with how often they stand there, and all their letters. */
interface Words {
  count: Map<string, number>;
  all: number;
  first: string;
}
function wordsIn(el: Element): Words {
  const count = new Map<string, number>();
  let all = 0;
  const first = el instanceof HTMLTableRowElement ? (el.cells[0]?.textContent ?? '').trim() : '';
  for (const token of tokensOf(el.textContent ?? '')) {
    if (!token.trim()) continue;
    count.set(token, (count.get(token) ?? 0) + 1);
    all += token.length;
  }
  return { count, all, first };
}
/** 0 to 1; a row with the same first cell is the same row. */
function likeness(a: Words, b: Words): number {
  let same = 0;
  for (const [word, n] of a.count) same += Math.min(n, b.count.get(word) ?? 0) * word.length;
  const how = same / Math.max(a.all, b.all, 1);
  return a.first && a.first === b.first ? how + 1 : how;
}
const kindOf = (el: Element): string =>
  isTable(el)
    ? 'table'
    : isCode(el)
      ? 'code'
      : el.matches('p, div') && isText(el)
        ? 'p'
        : el.matches(HEADING)
          ? 'h'
          : el.tagName;

const ALIKE = 0.34;
/** Beyond this many possible pairs not all of them are tried. */
const MOST = 40_000;

/** By the first cell or the whole text, and what stands between two such by its place. */
function roughly(
  olds: readonly Element[],
  news: readonly Element[],
  how: (i: number, j: number) => number,
): [number, number][] {
  const name = (el: Element) =>
    (el instanceof HTMLTableRowElement ? el.cells[0] : el)?.textContent?.trim() ?? '';
  const out: [number, number][] = [];
  let [i, j] = [0, 0];
  const end = { from: olds.length, less: 0, to: news.length, plus: 0 };
  for (const { from, less, to, plus } of [...blocksOf(olds.map(name), news.map(name)), end]) {
    for (; j < to; i++, j++) out.push([i, j]);
    for (let k = 0; k < Math.min(less, plus); k++) out.push([from + k, to + k]);
    [i, j] = [from + less, to + plus];
  }
  return out.filter(([x, y]) => how(x, y) > 0);
}

/** Pairs of the old and new blocks of one change, in order; what is in none went or came. */
export function partners(
  olds: readonly Element[],
  news: readonly Element[],
  /** Where each old line that stayed stands now: two blocks that share one belong together. */
  stayed: ReadonlyMap<number, number>,
): [number, number][] {
  if (olds.length === 0 || news.length === 0) return [];
  const [a, b] = [olds.map(wordsIn), news.map(wordsIn)];
  const [ka, kb] = [olds.map(kindOf), news.map(kindOf)];
  const places = news.map(spanOf);
  const lines = olds.map((el) => {
    const span = spanOf(el);
    for (let n = span?.[0] ?? 1; n <= (span?.[1] ?? 0); n++)
      if (stayed.has(n)) return stayed.get(n)!;
    return 0;
  });
  const how = (i: number, j: number) => {
    if (ka[i] !== kb[j]) return 0;
    // A table has one: its rows are compared, however few of them are alike.
    if (olds[i]!.tagName === 'TBODY') return 2;
    const span = places[j];
    if (span && lines[i]! >= span[0] && lines[i]! <= span[1]) return 2;
    const value = likeness(a[i]!, b[j]!);
    return value >= ALIKE ? value : 0;
  };
  if (olds.length * news.length > MOST) return roughly(olds, news, how);
  // The pairs that together have the most in common.
  const width = news.length + 1;
  const best = new Float64Array((olds.length + 1) * width);
  const score = new Float64Array(olds.length * news.length);
  for (let i = olds.length - 1; i >= 0; i--) {
    for (let j = news.length - 1; j >= 0; j--) {
      const own = (score[i * news.length + j] = how(i, j));
      best[i * width + j] = Math.max(
        best[(i + 1) * width + j]!,
        best[i * width + j + 1]!,
        own ? own + best[(i + 1) * width + j + 1]! : 0,
      );
    }
  }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < olds.length && j < news.length;) {
    const own = score[i * news.length + j]!;
    if (own && best[i * width + j] === own + best[(i + 1) * width + j + 1]!) out.push([i++, j++]);
    else if (best[(i + 1) * width + j]! >= best[i * width + j + 1]!) i++;
    else j++;
  }
  return out;
}

/**
 * Two tables with other columns: each gets an empty one where only the other
 * has something, so that their cells can be compared one by one.
 */
export function evenColumns(old: Element, now: Element): void {
  const rows = (el: Element) => [...el.querySelectorAll<HTMLTableRowElement>('tr')];
  const [a, b] = [rows(old), rows(now)];
  const heads = (row: HTMLTableRowElement | undefined) =>
    [...(row?.cells ?? [])].map((cell) => cell.textContent?.trim() ?? '');
  const [ha, hb] = [heads(a[0]), heads(b[0])];
  if (ha.length === hb.length) return;
  const add = (all: HTMLTableRowElement[], at: number, n: number) => {
    for (const row of all) {
      for (let i = 0; i < n; i++) {
        const cell = document.createElement(row.cells[0]?.tagName === 'TH' ? 'th' : 'td');
        row.insertBefore(cell, row.cells[at] ?? null);
      }
    }
  };
  for (const { from, less, to, plus } of blocksOf(ha, hb).reverse()) {
    if (less > plus) add(b, to + plus, less - plus);
    if (plus > less) add(a, from + less, plus - less);
  }
}
