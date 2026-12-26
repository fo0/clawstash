import { splitHighlightedLines } from '../../utils/code-lines';
import { patternsOf } from '../shared/words';
import { direct } from './direction';
import { hitsIn, lineClass, HIT_CLASS, type LineRange, type Marks } from './marks';
import { readOutline, type OutlineItem } from './outline';

/** Stands before the lines our parser writes; HTML in a stash cannot know it. */
export const OWN = `${Math.random().toString(36).slice(2)}:`;

/**
 * `data-` attributes tell the screens where things are, so none may come from
 * the document: a line of minus two billion would keep the browser counting.
 */
function dropForeign(body: HTMLElement): void {
  for (const el of body.querySelectorAll('*')) {
    for (const { name, value } of [...el.attributes]) {
      if (!name.startsWith('data-') || name === 'data-mermaid-source') continue;
      if (value.startsWith(OWN)) el.setAttribute(name, value.slice(OWN.length));
      else el.removeAttribute(name);
    }
  }
}

/**
 * Second pass over the sanitised HTML of a Markdown page: the classes of the
 * draft (the sanitiser allows none of them, so stash text cannot borrow them),
 * and the marks. It works on the string before React writes it: whatever an
 * effect added to the mounted blob would be gone with its next write (#286).
 *
 * Only classes, roles, wrappers and our own spans are added. No text becomes
 * markup and no attribute value comes from the document except the heading of
 * a column, written through `setAttribute`.
 */
export function decorate(
  html: string,
  source: string,
  marks: Marks = {},
): { html: string; outline: OutlineItem[] } {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  dropForeign(body);
  direct(body, html);
  body.querySelectorAll('table').forEach(dressTable);
  body.querySelectorAll('li input[type="checkbox"]').forEach(dressTask);
  const outline = readOutline(body);
  if (marks.lines?.length) markLines(body, source, marks.lines);
  for (const pattern of patternsOf(marks.words ?? '', 'text')) if (markWords(body, pattern)) break;
  return { html: body.innerHTML, outline };
}

/** Widths at which `content.css` turns the rows of a table into blocks. */
const STEPS = [300, 400, 500, 600];

/** Pixels a cell needs to read well: its longest word, or its whole text up to two short words. */
function widthOf(cell: Element): number {
  let longest = 0;
  let all = 0;
  const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const text = walk.currentNode.nodeValue ?? '';
    const code = walk.currentNode.parentElement?.closest('code');
    const pad = code ? 9 : 0;
    for (const word of code ? [text] : text.split(/\s+/)) {
      longest = Math.max(longest, word.length * 7.3 + pad);
    }
    all += text.length * 7.3 + pad;
  }
  return Math.max(longest, Math.min(all, 118));
}

function dressTable(table: HTMLTableElement): void {
  if (table.parentElement?.closest('table')) return;
  const scroll = document.createElement('div');
  scroll.className = 'in-scroll';
  if (table.dir) scroll.dir = table.dir;
  table.replaceWith(scroll);
  scroll.append(table);

  // Only a table of plain rows can stack: one row of heads, the same cells below each.
  const head = [...table.querySelectorAll('thead > tr > th')];
  const rows = [...table.querySelectorAll<HTMLTableRowElement>('tbody > tr')];
  if (
    head.length < 2 ||
    table.tHead?.rows.length !== 1 ||
    table.querySelector('table, .mermaid-placeholder, pre, [colspan], [rowspan]') ||
    rows.some((r) => r.cells.length !== head.length)
  ) {
    return;
  }
  const need = head.map((h) => widthOf(h));
  for (const row of rows) {
    [...row.cells].forEach((cell, i) => {
      need[i] = Math.max(need[i], widthOf(cell));
      cell.setAttribute('data-h', head[i].textContent?.trim() ?? '');
      cell.setAttribute('role', 'cell');
      if (/^\S{1,12}$/.test(cell.textContent ?? '')) cell.classList.add('in-nb');
      const inner = document.createElement('div');
      inner.className = 'in-cell';
      inner.append(...cell.childNodes);
      cell.append(inner);
    });
  }
  const sum = need.reduce((a, n) => a + n, (head.length - 1) * 14);
  const step = STEPS.find((s) => s >= sum) ?? STEPS[STEPS.length - 1];
  table.classList.add(head.length === 2 ? 'in-t2' : `in-s${step}`);
  // Stacked rows are no longer a table to the browser, so say what they are.
  table.setAttribute('role', 'table');
  table.querySelectorAll('thead, tbody').forEach((el) => el.setAttribute('role', 'rowgroup'));
  table.querySelectorAll('tr').forEach((el) => el.setAttribute('role', 'row'));
  head.forEach((el) => el.setAttribute('role', 'columnheader'));
}

function dressTask(box: Element): void {
  const item = box.closest('li')!;
  const first = item.firstElementChild === box ? item : item.firstElementChild;
  if (first?.firstElementChild !== box) return;
  item.classList.add('in-task');
  item.parentElement?.classList.add('in-tasks');
  box.setAttribute('aria-label', box.hasAttribute('checked') ? 'Done' : 'Open');
}

const LISTS = new Set(['UL', 'OL']);

/** Colour the innermost block of every marked line that is not blank. */
function markLines(body: HTMLElement, source: string, ranges: readonly LineRange[]): void {
  const lines = source.split(/\r\n|\r|\n/);
  const owner = new Map<number, Element>();
  for (const el of body.querySelectorAll('[data-line]')) {
    const from = Number(el.getAttribute('data-line'));
    const to = Math.min(Number(el.getAttribute('data-end') ?? from), lines.length);
    for (let n = from; n <= to; n++) owner.set(n, el);
  }
  const done = new Set<Element>();
  for (const [n, el] of owner) {
    const name = lines[n - 1]?.trim() ? lineClass(ranges, n) : '';
    if (!name || done.has(el)) continue;
    done.add(el);
    const code = el.querySelector(':scope > pre > code');
    if (!code || !isPlainCode(code)) {
      ownPart(el).classList.add(name);
      continue;
    }
    const from = Number(el.getAttribute('data-line'));
    code.innerHTML = splitHighlightedLines(code.innerHTML)
      .map((line, i) => {
        const at = lineClass(ranges, from + i);
        return at ? `<span class="in-row ${at}">${line}\n</span>` : `${line}\n`;
      })
      .join('');
  }
}

/**
 * Text and spans with a class, as Prism writes them. The splitter below reads
 * tags as strings, so nothing else may come before it: HTML of a stash hides
 * markup in comments and attributes. The copy button accepts nothing else, too.
 */
function isPlainCode(code: Element): boolean {
  return [...code.childNodes].every(
    (node) =>
      node instanceof Text ||
      (node instanceof HTMLSpanElement &&
        [...node.attributes].every((it) => it.name === 'class' && /^[\w\s-]*$/.test(it.value)) &&
        isPlainCode(node)),
  );
}

/** The part of a list item that is its own text, without the lists inside it. */
function ownPart(el: Element): Element {
  if (el.tagName !== 'LI' || ![...el.children].some((c) => LISTS.has(c.tagName))) return el;
  const own = document.createElement('div');
  while (el.firstChild && !LISTS.has(el.firstChild.nodeName)) own.append(el.firstChild);
  el.prepend(own);
  return own;
}

const BLOCKS = new Set(
  'ADDRESS ARTICLE ASIDE BLOCKQUOTE CAPTION DD DETAILS DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER HR IMG INPUT LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL VIDEO'.split(
    ' ',
  ),
);
/** Elements whose text is not shown as text, or is written back without escaping. */
const RAW = new Set(
  'BUTTON IFRAME NOEMBED NOFRAMES OPTION PLAINTEXT SELECT TEXTAREA TITLE XMP'.split(' '),
);

/**
 * Mark every hit of `pattern`, also where it crosses inline tags
 * (`reverse **proxy**`) or a line break. The text of one block is searched as
 * a whole; each text node then gets its share. Returns whether there was a hit.
 */
function markWords(body: HTMLElement, pattern: RegExp): boolean {
  let run: { node: Text | null; text: string }[] = [];
  let found = false;
  const flush = () => {
    const hits = hitsIn(run.map((r) => r.text).join(''), pattern);
    let at = 0;
    for (const { node, text } of run) {
      if (node) wrapHits(node, hits, at);
      at += text.length;
    }
    found ||= hits.length > 0;
    run = [];
  };
  const visit = (parent: Node) => {
    for (const child of [...parent.childNodes]) {
      if (child instanceof Text) {
        run.push({ node: child, text: child.data });
      } else if (child instanceof Element) {
        if (RAW.has(child.tagName) || child.classList.contains('heading-anchor')) continue;
        if (child.tagName === 'BR') run.push({ node: null, text: ' ' });
        const block = BLOCKS.has(child.tagName);
        if (block) flush();
        visit(child);
        if (block) flush();
      }
    }
  };
  visit(body);
  flush();
  return found;
}

function wrapHits(node: Text, hits: readonly [number, number][], at: number): void {
  const text = node.data;
  const parts: (Node | string)[] = [];
  let done = 0;
  for (const [from, to] of hits) {
    const a = Math.max(from - at, 0);
    const b = Math.min(to - at, text.length);
    if (a >= b) continue;
    const hit = document.createElement('span');
    hit.className = HIT_CLASS;
    hit.textContent = text.slice(a, b);
    parts.push(text.slice(done, a), hit);
    done = b;
  }
  if (parts.length > 0) node.replaceWith(...parts, text.slice(done));
}
