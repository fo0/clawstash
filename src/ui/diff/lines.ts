import { diffArrays, diffWordsWithSpace } from 'diff';

/** Lines that differ in one place. All positions count from 0. */
export interface Block {
  /** Where it starts in the old text, and how many of its lines go. */
  from: number;
  less: number;
  /** Where it starts in the new text, and how many lines come. */
  to: number;
  plus: number;
}

/** Beyond this many edits the two texts have little in common: one block says the same. */
const MAX_EDITS = 2000;

export const linesOf = (text: string): string[] => (text === '' ? [] : text.split('\n'));

/** What changed between two texts. Fast for a long text with few changes: only the middle is compared. */
export function blocksOf(old: readonly string[], now: readonly string[]): Block[] {
  const most = Math.min(old.length, now.length);
  let head = 0;
  while (head < most && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < most - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  const less = old.length - head - tail;
  const plus = now.length - head - tail;
  if (!less && !plus) return [];
  const whole = [{ from: head, less, to: head, plus }];
  if (!less || !plus) return whole;
  const parts = diffArrays(old.slice(head, head + less), now.slice(head, head + plus), {
    maxEditLength: MAX_EDITS,
  });
  if (!parts) return whole;

  const blocks: Block[] = [];
  let from = head;
  let to = head;
  let open: Block | null = null;
  for (const part of parts) {
    const n = part.value.length;
    if (!part.added && !part.removed) {
      from += n;
      to += n;
      open = null;
      continue;
    }
    if (!open) blocks.push((open = { from, less: 0, to, plus: 0 }));
    if (part.removed) {
      open.less += n;
      from += n;
    } else {
      open.plus += n;
      to += n;
    }
  }
  return blocks;
}

export interface Count {
  plus: number;
  less: number;
}
export const countOf = (blocks: readonly Block[]): Count => ({
  plus: blocks.reduce((sum, it) => sum + it.plus, 0),
  less: blocks.reduce((sum, it) => sum + it.less, 0),
});

/** Lines somebody would say were changed: one that was rewritten counts once. */
export const linesChanged = (blocks: readonly Block[]): number =>
  blocks.reduce((sum, it) => sum + Math.max(it.plus, it.less), 0);

/** A piece of a line; `on` when only this side has it. */
export interface Piece {
  text: string;
  on: boolean;
}

const WORDS_LIMIT = 2000;

/** The words that differ within a line, for both sides; null when nearly all of it does. */
export function wordsOf(old: string, now: string): { old: Piece[]; now: Piece[] } | null {
  if (old.length > WORDS_LIMIT || now.length > WORDS_LIMIT) return null;
  const out = { old: [] as Piece[], now: [] as Piece[] };
  let same = 0;
  for (const { value, added, removed } of diffWordsWithSpace(old, now)) {
    if (!added && !removed) same += value.trim().length;
    if (!added) out.old.push({ text: value, on: !!removed });
    if (!removed) out.now.push({ text: value, on: !!added });
  }
  return same * 3 >= Math.max(old.trim().length, now.trim().length) ? out : null;
}

/** For each changed line of the new text its pieces, or null when the whole line is new. */
export function marksOf(
  old: readonly string[],
  now: readonly string[],
  blocks: readonly Block[],
): ReadonlyMap<number, readonly Piece[] | null> {
  const marks = new Map<number, readonly Piece[] | null>();
  for (const { from, less, to, plus } of blocks) {
    // Of a large rewrite the words say nothing.
    const paired = less <= 50 && plus <= 50;
    for (let i = 0; i < plus; i++) {
      const words = paired && i < less ? wordsOf(old[from + i]!, now[to + i]!) : null;
      marks.set(to + i, words?.now ?? null);
    }
  }
  return marks;
}
