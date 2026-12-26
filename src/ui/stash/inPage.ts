import { readHtml } from '../../utils/markdown';
import { tryPage } from '../content/markdown';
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

function pageOf(lines: readonly string[]): HTMLElement | null {
  const page = tryPage(withoutFront(lines.join('\n')));
  if (!page) return null;
  const body = readHtml(page.html);
  settle(body, lines);
  return body;
}

/** Ids of this page only, and no link to a place that is not shown. */
function settleIds(body: HTMLElement, prefix: string): void {
  const ids = new Set<string>();
  for (const el of body.querySelectorAll('[id]')) {
    ids.add(el.id);
    el.id = prefix + el.id;
  }
  for (const a of body.querySelectorAll('a[href^="#"]')) {
    const id = a.getAttribute('href')!.slice(1);
    if (ids.has(id)) a.setAttribute('href', `#${prefix}${id}`);
    else a.removeAttribute('href');
  }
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

  const old = pageOf(before);
  yield;
  const now = old && pageOf(after);
  yield;
  if (!old || !now) return null;
  const stayed = stayedOf(change);
  const kept = new Set(stayed.values());
  const work: Work = { spots: [], before, after, stayed, kept, old: new Set(), now: new Set() };
  mergeBoxes(work, old, now);
  if (work.spots.length === 0 || !isClear(work, change)) return null;

  const stops = setStops(work.spots, blocks);
  const hot = new Set<Element>();
  for (const { el } of work.spots) {
    for (let it: Element | null = el; it && !hot.has(it); it = it.parentElement) hot.add(it);
  }
  fold(now, hot);
  settleIds(now, `c-${name}-`);

  // Elements were moved, and the parser has its own mind about what may stand
  // where. Only what it reads back as it stands here is shown: nothing that
  // was text can be markup then, whatever the sanitiser let through.
  now.normalize();
  const html = now.innerHTML;
  yield;
  return readHtml(html).isEqualNode(now) ? { html, stops } : null;
}
