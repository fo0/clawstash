import type { QueryPhrase } from './_fts-query';
import { TokenCursor, getFtsTokenizer } from './_fts-tokenizer';

/**
 * Match snippets for search results, in time proportional to the text.
 *
 * A port of FTS5's `snippet()`: same window, same scores, same markers, so the
 * output is the same string (compared in `__tests__/fts-snippet.test.ts`). The
 * original compares every match in a text with every other one and cannot be
 * interrupted; this one slides its window over the matches once, and a limit on
 * the matches per search bounds it further.
 */

/**
 * Matches considered per search, and what every further text still gets. High
 * enough for a page of log files; beyond it a snippet shows the best window of
 * the first part of the text.
 */
const MAX_MATCHES = 200_000;
const MIN_MATCHES = 1_000;

/** Distinct words per search whose index term is looked up in SQLite. */
const MAX_LOOKUPS = 5_000;

/** The porter stemmer leaves longer words as they are. */
const MAX_STEMMED_LENGTH = 64;

/** No query term is longer, so the rest of a word cannot change the result. */
const MAX_COMPARED_LENGTH = 2_048;

/** Cached words per search and their length, to bound the memory they take. */
const MAX_CACHED_WORDS = 50_000;
const MAX_CACHED_LENGTH = 256;

/** Words collected before their terms are looked up together. */
const CHUNK_SIZE = 1_024;

/** Every how many tokens the scan notes the position in the text. */
const CHECKPOINT_INTERVAL = 1_024;

const ELLIPSIS = '…';

/** What a word of the text means for the query. */
interface WordMatch {
  term: string;
  /** Phrases whose last term accepts this word. */
  completes: number[];
}

/** A phrase match: `at` is the index of its first token. */
interface Match {
  at: number;
  phrase: number;
}

interface Scan {
  matches: Match[];
  /** Token indexes at which a sentence starts. */
  sentences: number[];
  /** Position of every `CHECKPOINT_INTERVAL`th token, starting with the first. */
  checkpoints: number[];
  /** Tokens in the text; `Infinity` when the scan stopped early. */
  tokenCount: number;
}

/** Tokens that may match, waiting for their terms. */
interface Candidates {
  indexes: number[];
  words: string[];
}

/** Finds phrases in a stream of words that match one of their terms. */
class PhraseMatcher {
  /** Terms of the words directly before the current one. */
  private readonly before: string[] = [];
  private lastIndex = -1;
  private readonly longestPhrase: number;

  constructor(
    private readonly phrases: QueryPhrase[],
    private readonly matches: Match[],
    private readonly limit: number,
  ) {
    this.longestPhrase = Math.max(...phrases.map((phrase) => phrase.terms.length));
  }

  get isFull(): boolean {
    return this.matches.length >= this.limit;
  }

  add(index: number, { term, completes }: WordMatch): void {
    const { before } = this;
    if (this.lastIndex !== index - 1) before.length = 0;
    for (const phrase of completes) {
      const { terms } = this.phrases[phrase];
      const offset = before.length - (terms.length - 1);
      let complete = offset >= 0;
      for (let i = 0; complete && i < terms.length - 1; i++) {
        complete = terms[i] === before[offset + i];
      }
      if (complete) this.matches.push({ at: index - (terms.length - 1), phrase });
    }
    before.push(term);
    if (before.length >= this.longestPhrase) before.shift();
    this.lastIndex = index;
  }
}

/** Matches inside a window that only moves forward, scored like FTS5 does. */
class ScoreWindow {
  private from = 0;
  private to = 0;
  private distinct = 0;
  private readonly counts: number[];

  constructor(
    private readonly matches: Match[],
    private readonly size: number,
    phraseCount: number,
  ) {
    this.counts = new Array<number>(phraseCount).fill(0);
  }

  /** 1000 points per phrase in the window, 1 per repetition. */
  scoreAt(begin: number): number {
    const { matches, counts } = this;
    while (this.to < matches.length && matches[this.to].at < begin + this.size) {
      if (counts[matches[this.to++].phrase]++ === 0) this.distinct++;
    }
    while (this.from < this.to && matches[this.from].at < begin) {
      if (--counts[matches[this.from++].phrase] === 0) this.distinct--;
    }
    return this.distinct * 999 + (this.to - this.from);
  }

  get last(): Match {
    return this.matches[this.to - 1];
  }
}

/** A word without case and accents, close to its `unicode61` token. */
function simplify(word: string): string {
  return word.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase();
}

/**
 * For comparing the start of words. Fully decomposed, so that it can be applied
 * to a single letter as well. Through upper case, to join variants such as the
 * long s; lower case before that, because a capital sharp s has no other form.
 */
function fold(word: string): string {
  const plain = word.normalize('NFD').replace(/\p{M}/gu, '');
  return plain.toLowerCase().toUpperCase().toLowerCase();
}

/** A copy: V8 keeps the whole text in memory as long as a slice of it is used. */
function detached(slice: string): string {
  return Buffer.from(slice, 'utf16le').toString('utf16le');
}

export class SnippetBuilder {
  private readonly tokenizer = getFtsTokenizer();
  private readonly classes = this.tokenizer.charClasses();
  private readonly words = new Map<string, WordMatch | null>();
  private readonly stems: string[];
  /** Whether a word that starts with this UTF-16 unit can match, once known. */
  private readonly firstUnits = new Map<number, boolean>();
  private lookupsLeft = MAX_LOOKUPS;
  private matchesLeft = MAX_MATCHES;

  constructor(
    private readonly phrases: QueryPhrase[],
    private readonly open: string,
    private readonly close: string,
  ) {
    // Porter changes at most the last letter it keeps ("policy" -> "polici"),
    // so a word can only match a term when it starts with the rest of it.
    const stems = phrases.flatMap((phrase) => phrase.terms).map(fold);
    this.stems = [...new Set(stems.map((term) => term.slice(0, Math.max(1, term.length - 1))))];
  }

  /**
   * The best `size` tokens of `text` with every match marked, or undefined when
   * nothing in it matches.
   */
  build(text: string, size: number): string | undefined {
    const scan = this.scan(text, size, Math.max(MIN_MATCHES, this.matchesLeft));
    this.matchesLeft -= scan.matches.length;
    if (scan.matches.length === 0) return undefined;
    return this.render(text, scan, this.bestStart(scan, size), size);
  }

  // === Matching ===

  /** One pass over the text; stops early once `limit` matches are found. */
  private scan(text: string, size: number, limit: number): Scan {
    const scan: Scan = { matches: [], sentences: [], checkpoints: [], tokenCount: Infinity };
    const matcher = new PhraseMatcher(this.phrases, scan.matches, limit);
    const pending: Candidates = { indexes: [], words: [] };
    const cursor = new TokenCursor(text, this.classes);
    let stopAfter = Infinity;
    while (cursor.next()) {
      const { index, start } = cursor;
      if (index > stopAfter) return scan;
      if (index % CHECKPOINT_INTERVAL === 0) scan.checkpoints.push(start);
      if (startsSentence(text, cursor)) scan.sentences.push(index);
      if (stopAfter !== Infinity) continue;

      if (!this.canStartMatch(text.charCodeAt(start))) continue;
      const word = text.slice(start, cursor.end);
      const known = pending.words.length === 0 ? this.words.get(word) : undefined;
      if (known) {
        matcher.add(index, known);
      } else if (known === undefined) {
        pending.indexes.push(index);
        pending.words.push(word);
        if (pending.words.length === CHUNK_SIZE) this.resolve(pending, matcher);
      }
      // The window around the last match still needs the tokens after it.
      if (matcher.isFull) stopAfter = index + size;
    }
    this.resolve(pending, matcher);
    scan.tokenCount = cursor.index + 1;
    return scan;
  }

  private canStartMatch(unit: number): boolean {
    let known = this.firstUnits.get(unit);
    if (known === undefined) {
      const isSurrogate = unit >= 0xd800 && unit <= 0xdfff;
      const letter = fold(String.fromCharCode(unit)).charAt(0);
      known = isSurrogate || this.stems.some((stem) => stem.startsWith(letter));
      this.firstUnits.set(unit, known);
    }
    return known;
  }

  /** Match the pending words and empty the list. */
  private resolve(pending: Candidates, matcher: PhraseMatcher): void {
    this.lookUpWords(pending.words);
    for (let i = 0; i < pending.words.length && !matcher.isFull; i++) {
      const match = this.matchWord(pending.words[i]);
      if (match) matcher.add(pending.indexes[i], match);
    }
    pending.indexes.length = 0;
    pending.words.length = 0;
  }

  /** Ask the tokenizer for the terms of all new words at once. */
  private lookUpWords(words: string[]): void {
    const unknown = new Set<string>();
    for (const word of words) {
      if (unknown.size >= this.lookupsLeft) break;
      if (word.length > MAX_STEMMED_LENGTH || unknown.has(word) || this.words.has(word)) continue;
      const folded = fold(word);
      if (this.stems.some((stem) => folded.startsWith(stem))) unknown.add(word);
      else this.remember(word, null);
    }
    this.lookupsLeft -= unknown.size;
    const asked = [...unknown];
    this.tokenizer.terms(asked).forEach(([term = ''], i) => {
      this.remember(asked[i], this.matchTerm(term));
    });
  }

  private remember(word: string, match: WordMatch | null): void {
    if (this.words.size >= MAX_CACHED_WORDS || word.length > MAX_CACHED_LENGTH) return;
    this.words.set(detached(word), match);
  }

  private matchTerm(term: string): WordMatch | null {
    const completes: number[] = [];
    let continues = false;
    this.phrases.forEach(({ terms, isPrefix }, phrase) => {
      const last = terms[terms.length - 1];
      if (isPrefix ? term.startsWith(last) : term === last) completes.push(phrase);
      continues ||= terms.includes(term);
    });
    return completes.length > 0 || continues ? { term, completes } : null;
  }

  private matchWord(word: string): WordMatch | null {
    const known = this.words.get(word);
    if (known !== undefined) return known;
    // Beyond the lookup limit, or too long for the stemmer.
    const match = this.matchTerm(simplify(detached(word.slice(0, MAX_COMPARED_LENGTH))));
    this.remember(word, match);
    return match;
  }

  // === Window ===

  /** Index of the token the snippet starts with. */
  private bestStart({ matches, sentences, tokenCount }: Scan, size: number): number {
    // Longer phrases are found at their end, so they can be out of order.
    if (this.phrases.some((phrase) => phrase.terms.length > 1)) {
      matches.sort((a, b) => a.at - b.at || a.phrase - b.phrase);
    }
    const atMatch = new ScoreWindow(matches, size, this.phrases.length);
    const atSentence = new ScoreWindow(matches, size, this.phrases.length);
    let bestScore = 0;
    let bestStart = 0;
    let sentence = 0;
    for (const { at } of matches) {
      // A window that centers the matches following this one ...
      const score = atMatch.scoreAt(at);
      if (score > bestScore) {
        const { last } = atMatch;
        const span = last.at + this.phrases[last.phrase].terms.length - at;
        const start = at - Math.trunc((size - span) / 2);
        bestScore = score;
        bestStart = Math.max(0, Math.min(start, tokenCount - size));
      }
      // ... or one that starts with the sentence, which earns a bonus.
      if (tokenCount <= size) continue;
      while (sentence + 1 < sentences.length && sentences[sentence + 1] <= at) sentence++;
      const start = sentences[sentence];
      if (start >= at) continue;
      const sentenceScore = atSentence.scoreAt(start) + (start === 0 ? 120 : 100);
      if (sentenceScore > bestScore) {
        bestScore = sentenceScore;
        bestStart = start;
      }
    }
    return bestStart;
  }

  // === Output ===

  private render(text: string, scan: Scan, first: number, size: number): string {
    const { matches, checkpoints, tokenCount } = scan;
    const last = first + size - 1;
    const spans = this.mergedSpans(matches, first, last);
    const checkpoint = Math.floor(first / CHECKPOINT_INTERVAL);
    const cursor = new TokenCursor(
      text,
      this.classes,
      checkpoint * CHECKPOINT_INTERVAL - 1,
      checkpoints[checkpoint],
    );
    let more = true;
    while (more && cursor.index < first) more = cursor.next();

    let copied = first > 0 ? cursor.start : 0;
    let out = first > 0 ? ELLIPSIS : '';
    let span = 0;
    while (more && cursor.index <= last) {
      if (cursor.index === spans[span]?.start) {
        out += text.slice(copied, cursor.start) + this.open;
        copied = cursor.start;
      }
      if (cursor.index === spans[span]?.end || cursor.index === last) {
        out += text.slice(copied, cursor.end);
        copied = cursor.end;
        if (spans[span] && cursor.index >= spans[span].start) {
          out += this.close;
          span++;
        }
      }
      more = cursor.next();
    }
    return out + (last >= tokenCount - 1 ? text.slice(copied) : ELLIPSIS);
  }

  /** Matches from token `first` to `last`, with overlapping ones joined. */
  private mergedSpans(
    matches: Match[],
    first: number,
    last: number,
  ): { start: number; end: number }[] {
    const spans: { start: number; end: number }[] = [];
    for (const { at, phrase } of matches) {
      if (at > last) break;
      const end = at + this.phrases[phrase].terms.length - 1;
      const open = spans[spans.length - 1];
      if (open && at <= open.end) open.end = Math.max(open.end, end);
      else spans.push({ start: at, end });
    }
    return spans.filter((span) => span.start >= first);
  }
}

/** A token after `.` or `:` and white space starts a sentence, as does the first. */
function startsSentence(text: string, { index, start }: TokenCursor): boolean {
  if (index === 0) return true;
  let pos = start - 1;
  while (pos >= 0 && isSpace(text.charCodeAt(pos))) pos--;
  if (pos === start - 1 || pos < 0) return false;
  const char = text[pos];
  return char === '.' || char === ':';
}

function isSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}
