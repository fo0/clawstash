import { limitOverlappingPhrases, type QueryPhrase } from './_fts-query';
import { getFtsTokenizer } from './_fts-tokenizer';
import { withoutMarks } from './_search-markers';

// Every token of a phrase opens its own index iterator, so the limit counts the
// parts FTS5 will look up, not the words the user typed: a single dotted word
// can hold hundreds of parts.
/** Shared by everything that looks a query up: a longer one finds nothing. */
export const MAX_QUERY_LENGTH = 2000;
const MAX_QUERY_TOKENS = 50;

/** The limit of `limitOverlappingPhrases`, for words of which any may match. */
const MAX_OVERLAPPING_PHRASES = 4;

/** From which share of the highest weight in a query a word counts as rare. */
const RARE_WEIGHT_SHARE = 0.75;

// Runs of letters and digits, close to what the `unicode61` tokenizer keeps
// together. Only measures the last part of a query word; what a word is split
// into, and how many parts that makes, is left to SQLite.
const TOKEN_RUNS = /[\p{L}\p{N}\p{Co}]+/gu;

/**
 * Turn user input into the phrases of an FTS5 MATCH expression: one quoted
 * string per word. FTS5 splits each string with the index's own tokenizer, so
 * `ai.example.com` becomes the phrase `ai example com` and matches the text as
 * it was indexed. Inside quotes no FTS5 operator or keyword is active. A string
 * without any token (`"..."`) is left out, as FTS5 ignores it. Returns [] for
 * empty input or when a limit is exceeded.
 */
export function parseQuery(input: string): QueryPhrase[] {
  // Guard against excessively long queries
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > MAX_QUERY_LENGTH) return [];

  const words: { text: string; isPrefix: boolean }[] = [];
  for (const word of trimmed.split(/\s+/)) {
    // Strip the marks so a query cannot carry them into match detection. `"`
    // would end the string and NUL would truncate it; the tokenizer splits at
    // both and at every other control character, so a space is equivalent.
    // eslint-disable-next-line no-control-regex
    const text = withoutMarks(word).replace(/["\x00-\x1F\x7F]/g, ' ');
    // NFC: a decomposed accent must not count as a split.
    const parts = text.normalize('NFC').match(TOKEN_RUNS) ?? [];

    // Prefix matching: "pyth" matches "python". In a phrase the star applies
    // to the last part. Skip 1-char prefix scans — `a*` matches every word
    // starting with `a` and can produce a very expensive scan with huge
    // result sets on big DBs.
    const isPrefix = [...(parts.at(-1) ?? '')].length >= 2;
    words.push({ text, isPrefix });
  }
  // Every word has at least one part, so this also bounds the lookup below.
  if (words.length > MAX_QUERY_TOKENS) return [];

  const terms = getFtsTokenizer().terms(words.map(({ text }) => text));
  const tokenCount = terms.reduce((sum, parts) => sum + Math.max(parts.length, 1), 0);
  if (tokenCount > MAX_QUERY_TOKENS) return [];

  const phrases = words.map(({ text, isPrefix }, i) => ({
    match: `"${text}"${isPrefix ? '*' : ''}`,
    terms: terms[i],
    isPrefix,
  }));
  return phrases.filter((phrase) => phrase.terms.length > 0);
}

/** MATCH expression for the stashes that hold every phrase. */
export function matchAll(phrases: QueryPhrase[]): string {
  return limitOverlappingPhrases(phrases)
    .map((phrase) => phrase.match)
    .join(' ');
}

/**
 * MATCH expression for the stashes that hold at least one phrase; undefined when
 * no stash does. `stashesWith` counts the stashes that match an expression.
 *
 * bm25() weighs a word by how few stashes hold it, but it adds the words up:
 * some common ones together, or one in a name, still beat the rare one the
 * query is about. A phrase that is named twice counts twice, so the rare ones are.
 */
export function matchAny(
  phrases: QueryPhrase[],
  stashesWith: (match: string) => number,
  stashCount: number,
): string | undefined {
  const words = limitChains(phrases)
    .map(({ match }) => ({ match, stashes: stashesWith(match) }))
    .filter(({ stashes }) => stashes > 0)
    // The weight bm25() gives the word.
    .map(({ match, stashes }) => ({
      match,
      weight: Math.log((stashCount - stashes + 0.5) / (stashes + 0.5)),
    }));
  if (words.length === 0) return undefined;
  const rare = RARE_WEIGHT_SHARE * Math.max(...words.map(({ weight }) => weight));
  return words
    .flatMap(({ match, weight }) => (weight > 0 && weight >= rare ? [match, match] : [match]))
    .join(' OR ');
}

/**
 * Bounds the phrases like `limitOverlappingPhrases`, but from the other end: the
 * longest word of a chain (`doc`, `docker`, ...) decides what holds all of them,
 * the shortest what holds any. All phrases that start the same longer one are
 * starts of each other, so counting them gives the depth of the chain.
 */
function limitChains(phrases: QueryPhrase[]): QueryPhrase[] {
  const kept: { phrase: QueryPhrase; key: string }[] = [];
  const keyed = phrases.map((phrase) => ({ phrase, key: chainKey(phrase) }));
  for (const entry of keyed.sort((a, b) => a.key.length - b.key.length)) {
    const depth = kept.filter(({ key }) => entry.key.startsWith(key)).length;
    if (depth < MAX_OVERLAPPING_PHRASES) kept.push(entry);
  }
  return kept.map(({ phrase }) => phrase);
}

/** One phrase matches wherever another does when its key starts the other's key. */
function chainKey({ terms, isPrefix }: QueryPhrase): string {
  return terms.join('\0') + (isPrefix ? '' : '\0');
}
