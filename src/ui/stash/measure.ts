import type { Piece } from './pack';

/**
 * Reads the pieces of a text that stands in one long column, and writes the
 * chosen breaks back. Only breaks, margins and repeated table heads are put on
 * the mounted page, and `clear` takes them off again; the text itself belongs
 * to `Content`.
 */
export interface Block extends Piece {
  /** Elements that begin with this piece, the innermost first; none for a line inside a block. */
  from: HTMLElement[];
  /** The rows to repeat when a column starts here. */
  head?: HTMLElement;
}

/** A block of this share of a column may be taken apart at its inner blocks. */
const LARGE = 0.4;
const HEADING = /^(H[1-6]|HEADER)$/;
const WHOLE = '.mermaid-placeholder, .in-bin, .in-none, .in-scroll[data-wide], img, svg, hr, video';
const BLOCKS = 'p, ul, ol, pre, blockquote, table, .in-scroll, .code-block';
const INNER = `:scope > :is(${BLOCKS})`;
/** The boxes `Content` and the tab put around a text. */
const FRAME = '.sp-file, .in, .in-md, .markdown-body, .in-scroll, [data-piece]';
const COLON = /:\s*$/;

const isBlock = (el: Element) => !getComputedStyle(el).display.startsWith('inline');

/** What a cut costs inside a table: whole if it can be, never a single row alone. */
function cutInTable(at: number, rows: number, tall: boolean): number {
  if (at === 0) return 4;
  const least = Math.min(at, rows - at);
  if (least < 2) return at < 2 ? 0.9 : 2;
  if (least < 3) return at < 3 ? 0.3 : 0.6;
  return tall ? 0.05 : 0.22;
}

export function readBlocks(root: HTMLElement, height: number): Block[] {
  const zero = root.getBoundingClientRect().top;
  const blocks: Block[] = [];
  const kinds: ('head' | 'colon' | 'other')[] = [];

  const add = (box: DOMRect, from: HTMLElement[], more: Partial<Block> = {}) => {
    const [top, bottom] = [box.top - zero, box.bottom - zero];
    blocks.push({ top, bottom, cut: 0, from, ...more });
    kinds.push('other');
  };

  /** A paragraph or code higher than a column: the browser cuts it between two lines. */
  const addLines = (el: HTMLElement, box: DOMRect) => {
    const text = el.querySelector<HTMLElement>(':scope > pre') ?? el;
    const style = getComputedStyle(text);
    const step = parseFloat(style.lineHeight) || 24;
    const pad = parseFloat(style.paddingTop) || 0;
    const count = Math.max(1, Math.round((box.height - 2 * pad) / step));
    for (let i = 0; i < count; i++) {
      const y = box.top - zero + pad + i * step;
      const near = Math.min(i, count - i);
      blocks.push({
        top: i ? y : box.top - zero,
        bottom: i === count - 1 ? box.bottom - zero : y + step,
        cut: i ? (near < 4 ? 1.2 : 0.02) : 0,
        lead: i ? pad : 0,
        tail: i < count - 1 ? pad : 0,
        from: i ? [] : [el],
      });
      kinds.push('other');
    }
  };

  const addTable = (table: HTMLTableElement) => {
    const { tHead } = table;
    const headHeight = tHead?.getBoundingClientRect().height ?? 0;
    const tall = table.getBoundingClientRect().height > height;
    const rows = [...table.rows].filter((row) => !tHead?.contains(row));
    if (headHeight) add(tHead!.getBoundingClientRect(), [tHead!]);
    rows.forEach((row, i) => {
      add(row.getBoundingClientRect(), [row], {
        cut: i || headHeight ? cutInTable(i, rows.length, tall) : 0,
        lead: i ? headHeight : 0,
        head: i && headHeight ? tHead! : undefined,
      });
    });
  };

  const addRows = (rows: HTMLElement[]) => {
    rows.forEach((row, i) => {
      const near = i < 5 || rows.length - i < 4;
      const gap = i > 0 && !rows[i - 1].querySelector('.in-t')?.textContent?.trim();
      add(row.getBoundingClientRect(), [row], { cut: !i ? 0 : near ? 0.6 : gap ? 0 : 0.05 });
    });
  };

  const addChildren = (el: HTMLElement, box: DOMRect) => {
    const before = blocks.length;
    // The own text of a list item, up to the first list or paragraph in it.
    const item = el.tagName === 'LI';
    const inner = item ? el.querySelector<HTMLElement>(INNER) : null;
    if (inner && el.firstChild !== inner) {
      const { top } = inner.getBoundingClientRect();
      if (top > box.top + 4) add(new DOMRect(box.x, box.top, box.width, top - box.top), []);
    }
    for (const child of el.children) {
      if (!item || child.matches(BLOCKS)) visit(child as HTMLElement);
    }
    if (blocks.length === before) return;
    // What stands around the inner blocks belongs to the first and the last of them.
    const [first, last] = [blocks[before], blocks[blocks.length - 1]];
    first.from.push(el);
    first.top = Math.min(first.top, box.top - zero);
    last.bottom = Math.max(last.bottom, box.bottom - zero);
  };

  const visit = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    // Also what only a screen reader finds: 1 px high and out of the flow.
    if (box.height < 2) return;
    const before = blocks.length;
    const tag = el.tagName;
    if (HEADING.test(tag)) {
      add(box, [el]);
      kinds[before] = 'head';
    } else if (tag === 'TABLE') {
      addTable(el as HTMLTableElement);
    } else if (el.classList.contains('in-lines')) {
      addRows([...el.querySelectorAll<HTMLElement>('.in-l')]);
    } else if (tag === 'P' || tag === 'PRE' || el.classList.contains('code-block')) {
      if (box.height > height) addLines(el, box);
      else add(box, [el]);
      if (tag === 'P' && COLON.test(el.textContent ?? '')) kinds[blocks.length - 1] = 'colon';
    } else if (tag === 'UL' || tag === 'OL') {
      const items = [...el.children] as HTMLElement[];
      addChildren(el, box);
      const at = new Map(items.map((item, i) => [item, i]));
      for (const block of blocks.slice(before + 1)) {
        const item = block.from.find((it) => at.has(it));
        if (!item) continue;
        const near = Math.min(at.get(item)!, items.length - at.get(item)!);
        block.cut = 0.03 + (near < 2 ? 0.05 : 0);
      }
    } else if (el.matches(WHOLE)) {
      add(box, [el]);
    } else if (tag === 'LI' || tag === 'BLOCKQUOTE') {
      const apart = tag === 'LI' ? box.height > height * LARGE && el.querySelector(INNER) : true;
      if (apart && (tag === 'LI' || box.height > height)) addChildren(el, box);
      else if (box.height > height) addLines(el, box);
      else add(box, [el]);
    } else if (el.matches(FRAME) || (el.children.length > 0 && [...el.children].every(isBlock))) {
      addChildren(el, box);
      if (blocks.length === before) add(box, [el]);
    } else if (box.height > height) {
      addLines(el, box);
    } else {
      add(box, [el]);
    }
    // A table, a code or a paragraph has its costs inside; between two blocks the first one counts.
    const first = blocks[before];
    if (!first || before === 0) return;
    const last = kinds[before - 1];
    if (last === 'head') first.cut = 4;
    else if (last === 'colon') first.cut = 3;
    else if (kinds[before] === 'head') first.cut = Math.min(first.cut, -0.02);
  };

  for (const file of root.children) {
    const before = blocks.length;
    visit(file as HTMLElement);
    if (blocks.length > before) blocks[before].opens = true;
  }
  return blocks;
}

/** Lets a column start at each of the given blocks. Returns what takes it back. */
export function breakAt(blocks: readonly Block[], starts: readonly number[]): () => void {
  const undo: (() => void)[] = [];
  for (const at of starts) {
    const { from, head } = blocks[at];
    // The first column starts by itself; a line inside a block gives way when the column is full.
    if (at === 0 || from.length === 0) continue;
    from.forEach((el, i) => {
      el.style.marginTop = '0';
      if (i === from.length - 1) el.style.breakBefore = 'column';
    });
    undo.push(() => {
      for (const el of from) {
        el.style.removeProperty('margin-top');
        el.style.removeProperty('break-before');
      }
    });
    if (!head) continue;
    // The break belongs before the repeated head.
    from[0].style.removeProperty('break-before');
    [...head.querySelectorAll('tr')].forEach((row, i) => {
      const again = row.cloneNode(true) as HTMLElement;
      again.removeAttribute('data-line');
      again.setAttribute('aria-hidden', 'true');
      again.classList.add('sp-again');
      if (i === 0) again.style.breakBefore = 'column';
      from[0].before(again);
      undo.push(() => again.remove());
    });
  }
  return () => undo.forEach((run) => run());
}
