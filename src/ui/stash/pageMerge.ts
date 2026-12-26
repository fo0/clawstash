import { blocksOf, type Block } from '../diff/blocks';
import { AROUND, unchanged } from './pageFold';
import {
  evenColumns,
  isCode,
  isTable,
  isText,
  keyOf,
  partners,
  spanOf,
  type Span,
} from './pageParts';
import { track } from './pageWords';

/** Puts what went into the new page and marks what came, element by element. */

/** A place that is marked, with the lines of both sides it stands for. */
export interface Spot {
  el: Element;
  old: Span | null;
  now: Span | null;
}
export interface Work {
  spots: Spot[];
  /** Where each old line that stayed stands now. */
  stayed: ReadonlyMap<number, number>;
  kept: ReadonlySet<number>;
  old: Set<number>;
  now: Set<number>;
}

const cover = (set: Set<number>, span: Span | null, dark?: ReadonlySet<number>) => {
  for (let n = span?.[0] ?? 1; n <= (span?.[1] ?? 0); n++) {
    if (!dark?.has(n - span![0])) set.add(n);
  }
};

function note(work: Work, el: Element, old: Span | null, now: Span | null): void {
  work.spots.push({ el, old, now });
  cover(work.old, old);
  cover(work.now, now);
}

function came(work: Work, el: Element): void {
  note(work, el, null, spanOf(el));
  el.classList.add('in-new');
}

/** Puts an old element where it stood; nothing in it can be jumped to. */
function went(work: Work, el: Element, box: Element, before: Element | null): void {
  note(work, el, spanOf(el), null);
  el.classList.add('sv-gone');
  for (const it of [el, ...el.querySelectorAll('[id]')]) it.removeAttribute('id');
  box.insertBefore(el, before);
}

/** The words of one block against those of its older self. */
function mergeText(work: Work, old: Element, now: Element): void {
  const { seen, dark } = track(old, now);
  if (!seen) return;
  const [from, to] = [spanOf(old), spanOf(now)];
  work.spots.push({ el: now, old: from, now: to });
  cover(work.old, from, dark.old);
  cover(work.now, to, dark.now);
  now.classList.add('in-new');
}

/** A row is one line: a mark in any of its cells says that it changed. */
function mergeRow(work: Work, old: HTMLTableRowElement, now: HTMLTableRowElement): void {
  const inner = (cell: Element) => cell.querySelector(':scope > .in-cell') ?? cell;
  let [seen, away] = [false, false];
  [...now.cells].forEach((cell, i) => {
    const before = old.cells[i];
    if (!before || keyOf(before) === keyOf(cell)) return;
    const found = track(inner(before), inner(cell));
    seen ||= found.seen;
    away ||= found.away;
  });
  if (!seen) return;
  now.classList.add('in-new');
  const [from, to] = [spanOf(old), spanOf(now)];
  if (away) work.spots.push({ el: now, old: from, now: to });
  else note(work, now, from, to);
}

/** Code line by line, as plain text: the lines that went struck above those that came. */
function mergeCode(work: Work, old: Element, now: Element): void {
  const linesOf = (el: Element) =>
    (el.querySelector('code')?.textContent ?? el.textContent ?? '').replace(/\n$/, '').split('\n');
  const [a, b] = [linesOf(old), linesOf(now)];
  const blocks = blocksOf(a, b);
  if (blocks.length === 0) return;
  const first = (el: Element) => Number(el.getAttribute('data-line'));
  const row = (text: string, tone: string) => {
    const el = document.createElement('span');
    el.className = `in-row ${tone}`;
    if (tone === 'sv-gone' && text.trim()) {
      // The line through it starts where its text does.
      const del = document.createElement('del');
      del.textContent = text.trimStart();
      el.append(text.slice(0, -del.textContent.length), del, '\n');
    } else el.append(`${text}\n`);
    return el;
  };
  const code = document.createElement('code');
  const same = (from: number, to: number) => {
    for (let i = from; i < to; i++) code.append(row(b[i]!, ''));
  };
  let at = 0;
  blocks.forEach(({ from, less, to, plus }, i) => {
    const near = i ? Math.min(at + AROUND, to) : 0;
    same(at, near);
    const next = Math.max(near, to - AROUND);
    if (next - near > 1) code.append(row(unchanged(next - near), 'sv-gap'));
    else same(near, next);
    same(next, to);
    const olds = a.slice(from, from + less).map((text) => row(text, 'sv-gone'));
    const news = b.slice(to, to + plus).map((text) => row(text, 'in-new'));
    code.append(...olds, ...news);
    const span = (el: Element, start: number, n: number): Span | null =>
      first(el) && n ? [first(el) + start, first(el) + start + n - 1] : null;
    note(work, (olds[0] ?? news[0])!, span(old, from, less), span(now, to, plus));
    at = to + plus;
  });
  // The fence is no line of the code, but what a new one did to it is seen.
  for (const [set, el] of [
    [work.old, old],
    [work.now, now],
  ] as const) {
    spanOf(el)?.forEach((line) => set.add(line));
  }
  const end = Math.min(b.length, at + AROUND);
  same(at, end);
  if (b.length - end > 1) code.append(row(unchanged(b.length - end), 'sv-gap'));
  else same(end, b.length);
  const pre = document.createElement('pre');
  pre.append(code);
  // Without its button: what it copies would hold the old lines too.
  if (now.tagName === 'PRE') now.replaceChildren(code);
  else now.replaceChildren(pre);
}

function merge(work: Work, old: Element, now: Element): void {
  if (isCode(now)) return mergeCode(work, old, now);
  if (now instanceof HTMLTableRowElement) return mergeRow(work, old as HTMLTableRowElement, now);
  if (isText(now) && isText(old)) return mergeText(work, old, now);
  if (isText(now) || isText(old)) {
    went(work, old, now.parentElement!, now);
    return came(work, now);
  }
  if (isTable(now)) {
    const [heads, others] = [old, now].map((el) => keyOf(el.querySelector('tr') ?? el));
    evenColumns(old, now);
    // Below each other its rows would hide the head that changed.
    if (heads !== others)
      now.querySelectorAll('table').forEach((el) => el.removeAttribute('class'));
  }
  mergeBoxes(work, old, now);
}

/**
 * Equal for two blocks that did not change. Where all lines stayed, they say
 * so. Two that only look the same do not belong together unless the diff says
 * so too: of two blocks that changed places it must be the same one that moved.
 */
function markOf(el: Element, placeOf: (line: number) => number | undefined, side: string): string {
  const span = spanOf(el);
  if (!span) return keyOf(el);
  const start = placeOf(span[0]);
  let line = span[0];
  while (line <= span[1] && start !== undefined && placeOf(line) === start + line - span[0]) line++;
  return line > span[1] ? `${start} ${line - span[0]}` : `${start ?? side}${keyOf(el)}`;
}

export function mergeBoxes(work: Work, old: Element, now: Element): void {
  const [olds, news] = [[...old.children], [...now.children]];
  const a = olds.map((el) => markOf(el, (line) => work.stayed.get(line), '-'));
  const b = news.map((el) => markOf(el, (line) => (work.kept.has(line) ? line : undefined), '+'));
  // The text of each item, before it is worked on.
  const heads =
    now.tagName === 'OL'
      ? [olds, news].map((all) => all.map((el) => keyOf(el.firstElementChild ?? el)))
      : [];
  const pairs: [number, number][] = [];
  let [from, to] = [0, 0];
  const step = (block: Block) => {
    for (; to < block.to; from++, to++) pairs.push([from, to]);
    const [gone, plus] = [
      olds.slice(block.from, block.from + block.less),
      news.slice(block.to, block.to + block.plus),
    ];
    let [i, j] = [0, 0];
    const upTo = (x: number, y: number) => {
      const next = plus[j] ?? news[block.to + block.plus] ?? null;
      for (; i < x; i++) went(work, gone[i]!, now, next);
      for (; j < y; j++) came(work, plus[j]!);
    };
    for (const [x, y] of partners(gone, plus, work.stayed)) {
      upTo(x, y);
      const [was, is] = [gone[i++]!, plus[j++]!];
      pairs.push([block.from + x, block.to + y]);
      if (keyOf(was) !== keyOf(is)) merge(work, was, is);
    }
    upTo(gone.length, plus.length);
    from = block.from + block.less;
    to = block.to + block.plus;
  };
  blocksOf(a, b).forEach(step);
  step({ from: olds.length, less: 0, to: news.length, plus: 0 });
  if (heads.length === 0) return;
  // One more above, and an item has another number.
  for (const [x, y] of pairs) {
    const [old, item] = [olds[x]!, news[y]!];
    if (old.getAttribute('value') === item.getAttribute('value')) continue;
    item.classList.add('sv-num');
    if (heads[0]![x] !== heads[1]![y]) continue;
    cover(work.old, first(old));
    cover(work.now, first(item));
  }
}
const first = (el: Element): Span | null => {
  const span = spanOf(el);
  return span && [span[0], span[0]];
};
