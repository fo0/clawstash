import { startOfStem, stemOf } from './stem';

/**
 * The words of a search and where they stand in a text, by the rules of the
 * server: a word is found by its stem and at the start of a word ("updated" finds
 * "updates"), whatever stands between its parts ("ai.example.com" finds
 * "ai-example-com"); quotes and other signs count for nothing. Everything typed
 * is escaped, no text ever becomes HTML. Used by the search and by the marks in a
 * text (`content/marks.ts`).
 */
export interface Segment {
  text: string;
  hit: boolean;
}

const RUNS = /[\p{L}\p{M}\p{N}\p{Co}]+/gu;
const EDGES = /^[^\p{L}\p{M}\p{N}\p{Co}]+|[^\p{L}\p{M}\p{N}\p{Co}]+$/gu;
const REST = '[\\p{L}\\p{M}\\p{N}\\p{Co}]*';
/** What may stand between two parts: within one line, or over the end of one. */
const GAP = { line: '[^\\p{L}\\p{N}\\n]{1,20}', text: '[^\\p{L}\\p{N}]{1,20}' } as const;

/** One space between words: the same search is the same question. */
export const tidy = (query: string): string => query.trim().replace(/\s+/g, ' ');

/** The words as they are looked for: `"caddy, (v2)"` is `caddy` and `v2`. */
export function wordsOf(query: string): string[] {
  const words = query.split(/[\s"\p{Cc}]+/u).map((word) => word.replace(EDGES, ''));
  return words.filter(Boolean);
}

/** Every part of them, as the server counts: `ai.example.com` is three. */
export const partsOf = (query: string): string[] => query.match(RUNS) ?? [];

/** "ä" is found as "a", as on the server; also where a text writes it as two signs. */
const bare = (text: string) =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');

/** Lower case, each letter one sign with what it carries. */
const plain = (text: string) => text.toLowerCase().normalize('NFC').replace(/\p{M}/gu, '');

/** A letter with everything it may carry: "a" finds "ä". */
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
  const letters = [...plain(run)].map((letter) => {
    const base = bare(letter);
    const all = new Set(letter + base + (carried!.get(base) ?? ''));
    return all.size > 1 ? `[${[...all].join('')}]` : letter;
  });
  return letters.map((letter) => `${letter}\\p{M}*`).join('');
}

/** One part of a word that was typed: `example` of `ai.example.com`. */
class Part {
  /** The first letters of every word it finds. As typed: the stem has lost the accents. */
  readonly lead: string;
  private readonly stem: string;
  private readonly typed: RegExp;
  /** How much of a word of the text is marked, once asked. */
  private readonly known = new Map<string, number>();

  /** The last part of a word is a beginning, unless it is one letter alone. */
  constructor(
    typed: string,
    private readonly begins: boolean,
  ) {
    this.stem = stemOf(bare(typed));
    this.lead = loosely([...plain(typed)].slice(0, [...startOfStem(this.stem)].length).join(''));
    this.typed = new RegExp(`^${loosely(typed)}`, 'iu');
  }

  /**
   * Of a longer word only what was typed, unless the word is another form of it;
   * 0 when it is none.
   */
  lengthIn(word: string): number {
    let length = this.known.get(word);
    if (length === undefined) {
      const other = stemOf(bare(word));
      const is = this.begins ? other.startsWith(this.stem) : other === this.stem;
      length = is ? (this.typed.exec(word)?.[0] ?? word).length : 0;
      this.known.set(word, length);
    }
    return length;
  }
}

/** Parts that stand side by side, as something to look for at one place. */
class Phrase {
  private readonly whole: RegExp;
  constructor(
    readonly parts: readonly Part[],
    gap: string,
  ) {
    this.whole = new RegExp(parts.map(({ lead }) => `(${lead}${REST})`).join(gap), 'iuy');
  }

  /** Where it ends if it stands at `at`, where `word` does; else 0. */
  endAt(text: string, at: number, word: string): number {
    const first = this.parts[0]!.lengthIn(word);
    if (!first || this.parts.length === 1) return first && at + first;
    this.whole.lastIndex = at;
    const found = this.whole.exec(text);
    if (!found) return 0;
    let length = 0;
    for (let i = 0; i < this.parts.length; i++) {
      length = this.parts[i]!.lengthIn(found[i + 1]!);
      if (!length) return 0;
    }
    return at + found[0].length - found.at(-1)!.length + length;
  }
}

const IN_WORD = /[\p{L}\p{N}]\p{M}*$/u;
function startsWord(text: string, at: number): boolean {
  if (at === 0 || text.charCodeAt(at - 1) < 48) return true;
  return !IN_WORD.test(text.slice(Math.max(0, at - 8), at));
}

/**
 * Finds phrases like a pattern does, for all that takes one: an expression alone
 * cannot tell the stem of a word. It looks for words with the right first
 * letters, the rest is read where they stand.
 */
class WordPattern extends RegExp {
  private readonly phrases: readonly Phrase[];
  /** `matchAll` makes a copy of it. */
  constructor(from: readonly Phrase[] | WordPattern, flags = 'giu') {
    const phrases = from instanceof WordPattern ? from.phrases : from;
    const leads = new Set(phrases.map(({ parts }) => parts[0]!.lead));
    super(`(?:${[...leads].join('|')})${REST}`, flags);
    this.phrases = phrases;
  }

  override exec(text: string): RegExpExecArray | null {
    for (;;) {
      const found = super.exec(text);
      if (!found) return null;
      const { index } = found;
      if (!startsWord(text, index)) continue;
      for (const phrase of this.phrases) {
        const end = phrase.endAt(text, index, found[0]);
        if (!end) continue;
        this.lastIndex = end;
        found[0] = text.slice(index, end);
        return found;
      }
    }
  }
}

let last: { query: string; within: keyof typeof GAP; patterns: RegExp[] } | undefined;

/**
 * What to look for, in order: all words side by side, then each of them.
 * `within: 'text'` where the end of a line is only a space.
 */
export function patternsOf(query: string, within: keyof typeof GAP = 'line'): RegExp[] {
  if (last?.query === query && last.within === within) return last.patterns;
  const words = wordsOf(query)
    .map((word) => (word.normalize('NFC').match(RUNS) ?? []).filter(bare))
    .filter((parts) => parts.length > 0)
    .map((typed) => ({
      size: typed.join('').length,
      parts: typed.map(
        (part, i) => new Part(part, i === typed.length - 1 && [...bare(part)].length > 1),
      ),
    }));
  const patterns: RegExp[] = [];
  const gap = GAP[within];
  if (words.length > 0) {
    const all = words.flatMap(({ parts }) => parts);
    patterns.push(new WordPattern([new Phrase(all, gap)]));
  }
  if (words.length > 1) {
    // The longest first.
    const each = [...words].sort((a, b) => b.size - a.size);
    patterns.push(new WordPattern(each.map(({ parts }) => new Phrase(parts, gap))));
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
