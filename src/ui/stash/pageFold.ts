import { count } from '../shared/count';
import { HEADING, isCode, linesIn } from './pageParts';

/** Leaves of a compared page only what stands around its changes. */

/** Rows and items kept beside a changed one. */
export const AROUND = 3;
/** What stands beside a change and is longer than this does not help to find it. */
const NEAR = 8;
const ROWS = 'ul, ol, tbody';

export const unchanged = (n: number, word = 'unchanged') => `${count(n)} ${word}`;

export function fold(box: Element, hot: ReadonlySet<Element>): void {
  const all = [...box.children];
  const keep = all.map((it) => hot.has(it));
  // What changed is the block itself, or it is code, which folds its own lines.
  if (!keep.includes(true) || isCode(box)) return;
  const short = (at: number) => !isCode(all[at]!) && linesIn(all[at]!) <= NEAR;
  if (box.matches(ROWS)) {
    all.forEach((it, i) => {
      if (!hot.has(it)) return;
      const end = Math.min(all.length - 1, i + AROUND);
      for (let k = Math.max(0, i - AROUND); k <= end; k++) keep[k] ||= short(k);
    });
  } else if (box.matches('li, table, .in-scroll')) keep.fill(true);
  else {
    all.forEach((it, i) => {
      if (it.tagName === 'SUMMARY') keep[i] = true;
      if (!hot.has(it)) return;
      const isHead = (at: number) => all[at]?.matches(HEADING);
      let head = i;
      while (head > 0 && !isHead(head)) head--;
      if (isHead(head)) keep[head] = true;
      if (all[i - 1]?.tagName === 'P') keep[i - 1] ||= short(i - 1);
      if (all[i + 1] && !isHead(i + 1)) keep[i + 1] ||= short(i + 1);
    });
  }
  for (let i = 0; i < all.length;) {
    if (keep[i]) {
      if (hot.has(all[i]!)) {
        fold(all[i]!, hot);
        if (all[i]!.tagName === 'DETAILS') all[i]!.setAttribute('open', '');
      }
      i++;
      continue;
    }
    let end = i;
    while (end < all.length && !keep[end]) end++;
    const run = all.slice(i, end);
    const n = run.reduce((sum, it) => sum + linesIn(it), 0);
    // A row in place of a row saves nothing.
    if (n > 1) put(box, run, n);
    i = end;
  }
}

function put(box: Element, run: readonly Element[], n: number): void {
  const others = run.every((it) => it.classList.contains('sv-num'));
  const text = unchanged(n, others ? 'with another number' : 'unchanged');
  let gap: HTMLElement;
  if (box.tagName === 'TBODY') {
    gap = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = Math.max(1, ...run.map((it) => it.childElementCount));
    cell.textContent = text;
    gap.append(cell);
  } else {
    gap = document.createElement(box.matches('ul, ol') ? 'li' : 'p');
    gap.textContent = text;
  }
  gap.className = 'sv-gap';
  run[0]!.replaceWith(gap);
  run.forEach((it) => it.remove());
}
