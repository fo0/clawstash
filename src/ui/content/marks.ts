/** Lines of the stored text, counted from 1, both ends included. */
export interface LineRange {
  from: number;
  to: number;
  /** `at` (default): where a hit or a jump landed. `new`: a line a version added or changed. */
  tone?: 'at' | 'new';
}

export interface Marks {
  /**
   * What was searched, as typed. Marked as a whole where it stands side by
   * side; if it stands nowhere like that, its words are marked one by one,
   * each at the start of a word. Upper and lower case are the same.
   */
  words?: string;
  lines?: readonly LineRange[];
}

/** Class of a marked word. Always a `<span>`: the copy button refuses code that holds anything else. */
export const HIT_CLASS = 'in-hit';
const HIT_OPEN = `<span class="${HIT_CLASS}">`;

export const LINE_CLASS = { at: 'in-focus', new: 'in-new' } as const;

/**
 * The searches to try in order: the phrase, then its single words. `gap` is
 * what may stand between two words of the phrase.
 */
export function patternsOf(words: string | undefined, gap = '\\s+'): RegExp[] {
  const parts = [...new Set((words ?? '').split(/\s+/).filter(Boolean))];
  if (parts.length === 0) return [];
  const safe = (s: string) => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  const phrase = (words ?? '').trim().split(/\s+/).map(safe).join(gap);
  const out = [new RegExp(phrase, 'giu')];
  if (parts.length > 1) {
    const each = parts.sort((a, b) => b.length - a.length).map(safe);
    out.push(new RegExp(`(?<![\\p{L}\\p{N}])(?:${each.join('|')})`, 'giu'));
  }
  return out;
}

/** Start and end of every hit in `text`. */
export function hitsIn(text: string, pattern: RegExp): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(pattern)) if (m[0]) out.push([m.index, m.index + m[0].length]);
  return out;
}

const PIECE_RE = /<[^>]*>|&[^;\s]+;|[^<&]+|&/g;

/**
 * Mark the hits in one line of highlighted code. `html` is Prism or
 * `escapeHtml` output of `text`: every entity stands for one character and `>`
 * never occurs inside a tag. A hit that spans several tokens is closed and
 * opened again at each tag, so the markup stays nested.
 */
export function markLine(html: string, text: string, pattern: RegExp): string {
  const hits = hitsIn(text, pattern);
  if (hits.length === 0) return html;
  let out = '';
  let at = 0;
  let k = 0;
  let open = false;
  const put = (piece: string, size: number) => {
    while (k < hits.length && hits[k][1] <= at) k++;
    const on = k < hits.length && hits[k][0] <= at;
    if (on !== open) out += on ? HIT_OPEN : '</span>';
    open = on;
    out += piece;
    at += size;
  };
  for (const [piece] of html.matchAll(PIECE_RE)) {
    if (piece[0] === '<') {
      if (open) out += '</span>';
      open = false;
      out += piece;
    } else if (piece[0] === '&') {
      put(piece, 1);
    } else {
      // Cut the run where a hit starts or ends.
      let i = 0;
      while (i < piece.length) {
        while (k < hits.length && hits[k][1] <= at) k++;
        const next = k < hits.length ? (hits[k][0] > at ? hits[k][0] : hits[k][1]) : Infinity;
        const n = Math.min(piece.length - i, next - at);
        put(piece.slice(i, i + n), n);
        i += n;
      }
    }
  }
  return open ? out + '</span>' : out;
}

/** The class a line carries, or '' when no range holds it. */
export function lineClass(ranges: readonly LineRange[], line: number): string {
  const hit = ranges.find((r) => line >= r.from && line <= r.to);
  return hit ? LINE_CLASS[hit.tone ?? 'at'] : '';
}
