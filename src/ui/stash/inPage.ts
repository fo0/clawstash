import { renderPage } from '../content/markdown';
import type { Block } from '../diff/blocks';
import type { FileChange } from './comparison';
import { fold } from './pageFold';
import { mergeBoxes, type Spot, type Work } from './pageMerge';
import { settle, type Span } from './pageParts';

/**
 * What changed in a Markdown file, inside its finished page.
 *
 * Both versions are rendered and sanitised as any page is. Their elements are
 * then compared, not their lines, and the old ones that went are put into the
 * new page. Nothing here turns text into markup: elements are moved, words are
 * wrapped, code is written as text. At the end the lines of the diff are held
 * against what is marked; if one of them is not to be seen the answer is null
 * and the file shows its lines.
 */
export interface PagePart {
  html: string;
  /** Changes one can step to. */
  stops: number;
}

/** In characters: at this length the longest step takes a quarter of a second. */
export const MOST_TEXT = 300_000;
/** Lines that changed; more is a rewrite and no longer to be read as a page. */
export const MOST_CHANGED = 1500;

// === Is all of it to be seen? ===

/** A line without what the page does not show either: blanks, the width of a column. */
const bare = (line: string): string => {
  const text = line
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/ ?\| ?/g, '|');
  return /^[\s|:-]+$/.test(text) && text.includes('|') ? text.replace(/-+/g, '-') : text;
};
const isMute = (line: string) => /^[\s>]*$/.test(line);

/** Every line of the change is marked, or differs only in blanks. */
function isClear(work: Work, { before, after, blocks }: FileChange): boolean {
  return blocks.every(({ from, less, to, plus }) => {
    const hidden = (lines: readonly string[], start: number, n: number, seen: Set<number>) =>
      lines
        .slice(start, start + n)
        .filter((line, i) => !isMute(line) && !seen.has(start + i + 1))
        .map(bare)
        .sort();
    const [a, b] = [hidden(before, from, less, work.old), hidden(after, to, plus, work.now)];
    return a.length === b.length && a.every((line, i) => line === b[i]);
  });
}

/** Marks the first place of each change, for the steps; returns how many there are. */
function setStops(spots: readonly Spot[], blocks: readonly Block[]): number {
  const meets = (span: Span | null, from: number, n: number) =>
    !!span && span[0] <= from + n && span[1] > from;
  const stops = new Set<Element>();
  for (const { from, less, to, plus } of blocks) {
    const here = spots.filter((it) => meets(it.old, from, less) || meets(it.now, to, plus));
    const top = here.reduce<Element | null>(
      (best, { el }) =>
        !best || best.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING ? el : best,
      null,
    );
    if (top) stops.add(top);
  }
  stops.forEach((el) => el.setAttribute('data-change', ''));
  return stops.size;
}

/** Counted from 1, as the lines of a page. */
function stayedOf({ after, blocks }: FileChange): Map<number, number> {
  const stayed = new Map<number, number>();
  let [from, to] = [0, 0];
  for (const block of [...blocks, { from: 0, less: 0, to: after.length, plus: 0 }]) {
    while (to < block.to) stayed.set(++from, ++to);
    from = block.from + block.less;
    to = block.to + block.plus;
  }
  return stayed;
}

/** What stands above the text of some files for programs, with its lines left empty. */
const withoutFront = (text: string): string =>
  text.replace(/^---[ \t]*\r?\n(?=[\w-]+:)[^]*?\n---[ \t]*(?=\r?\n|$)/, (all) =>
    all.replace(/[^\n]/g, ''),
  );

function pageOf(lines: readonly string[], idPrefix: string): HTMLElement {
  const { html } = renderPage(withoutFront(lines.join('\n')), { idPrefix });
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  settle(body, lines);
  return body;
}

/**
 * Null when the page cannot show the change, or not all of it. In steps, each
 * a part of the work of a long text: the browser may draw between them.
 */
export function* inPage(change: FileChange): Generator<void, PagePart | null, void> {
  const { name, before, after, blocks, count } = change;
  const size = (lines: readonly string[]) => lines.reduce((sum, it) => sum + it.length + 1, 0);
  if (blocks.length === 0 || count.plus + count.less > MOST_CHANGED) return null;
  if (Math.max(size(before), size(after)) > MOST_TEXT) return null;

  // The same for both, or every link into the page would differ.
  const idPrefix = `c-${name}-`;
  const old = pageOf(before, idPrefix);
  yield;
  const now = pageOf(after, idPrefix);
  yield;
  const stayed = stayedOf(change);
  const kept = new Set(stayed.values());
  const work: Work = { spots: [], stayed, kept, old: new Set(), now: new Set() };
  mergeBoxes(work, old, now);
  if (work.spots.length === 0 || !isClear(work, change)) return null;

  const stops = setStops(work.spots, blocks);
  const hot = new Set<Element>();
  for (const { el } of work.spots) {
    for (let it: Element | null = el; it && !hot.has(it); it = it.parentElement) hot.add(it);
  }
  fold(now, hot);
  const ids = new Set([...now.querySelectorAll('[id]')].map((el) => el.id));
  for (const a of now.querySelectorAll('a[href^="#"]')) {
    if (!ids.has(a.getAttribute('href')!.slice(1))) a.removeAttribute('href');
  }
  return { html: now.innerHTML, stops };
}
