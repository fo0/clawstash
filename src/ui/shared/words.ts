/**
 * The words of a search and where they stand in a text, by the rules of the
 * server: a word is found at the start of a word, whatever stands between its
 * parts ("ai.example.com" finds "ai-example-com"); quotes and other signs count
 * for nothing. Everything typed is escaped, no text ever becomes HTML. Used by
 * the search and by the marks in a text (`content/marks.ts`).
 */
export interface Segment {
  text: string;
  hit: boolean;
}

const RUNS = /[\p{L}\p{M}\p{N}\p{Co}]+/gu;
const EDGES = /^[^\p{L}\p{M}\p{N}\p{Co}]+|[^\p{L}\p{M}\p{N}\p{Co}]+$/gu;
const START = '(?<![\\p{L}\\p{N}])';
const END = '(?![\\p{L}\\p{N}])';
/** What may stand between two parts: within one line, or over the end of one. */
const GAP = { line: '[^\\p{L}\\p{N}\\n]{1,20}', text: '[^\\p{L}\\p{N}]{1,20}' } as const;

/** One space between words: the same search is the same question. */
export const tidy = (query: string): string => query.trim().replace(/\s+/g, ' ');

/** The words as they are looked for: `"caddy, (v2)"` is `caddy` and `v2`. */
export function wordsOf(query: string): string[] {
  const words = query.split(/[\s"\p{Cc}]+/u).map((word) => word.replace(EDGES, ''));
  return words.filter(Boolean);
}

/** A letter with everything it may carry: "a" finds "ä", as on the server. */
let carried: Map<string, string> | undefined;
function loosely(run: string): string {
  if (!carried) {
    carried = new Map();
    const ranges = [
      [0xc0, 0x24f],
      [0x1e00, 0x1eff],
    ] as const;
    for (const [from, to] of ranges) {
      for (let code = from; code <= to; code++) {
        const letter = String.fromCharCode(code);
        const base = bare(letter);
        if (letter !== letter.toLowerCase() || base === letter) continue;
        carried.set(base, (carried.get(base) ?? base) + letter);
      }
    }
  }
  const letters = [...bare(run)].map((letter) => {
    const more = carried!.get(letter);
    return more ? `[${more}]` : letter;
  });
  return letters.join('');
}
const bare = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** One letter alone must be a whole word, as on the server. */
const endOf = (last: string) => (/^(?:.|\[[^\]]+\])$/u.test(last) ? END : '');

let last: { query: string; within: keyof typeof GAP; patterns: RegExp[] } | undefined;

/**
 * What to look for, in order: all words side by side, then each of them.
 * `within: 'text'` where the end of a line is only a space.
 */
export function patternsOf(query: string, within: keyof typeof GAP = 'line'): RegExp[] {
  if (last?.query === query && last.within === within) return last.patterns;
  const gap = GAP[within];
  const words = wordsOf(query).map((word) => (word.match(RUNS) ?? []).map(loosely));
  const patterns: RegExp[] = [];
  if (words.length > 0) {
    const all = words.flat();
    patterns.push(new RegExp(START + all.join(gap) + endOf(all.at(-1)!), 'giu'));
  }
  if (words.length > 1) {
    const each = [...new Set(words.map((runs) => runs.join(gap) + endOf(runs.at(-1)!)))];
    each.sort((a, b) => b.length - a.length);
    patterns.push(new RegExp(`${START}(?:${each.join('|')})`, 'giu'));
  }
  last = { query, within, patterns };
  return patterns;
}

/** The first pattern that finds something in the text. */
export const patternIn = (text: string, query: string): RegExp | undefined =>
  patternsOf(query).find((pattern) => text.search(pattern) >= 0);

export function segmentsOf(text: string, query: string): Segment[] {
  const pattern = patternIn(text, query);
  if (!pattern) return text ? [{ text, hit: false }] : [];
  const out: Segment[] = [];
  let at = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > at) out.push({ text: text.slice(at, match.index), hit: false });
    out.push({ text: match[0], hit: true });
    at = match.index + match[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}
