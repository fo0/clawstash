/** One word of a search query, as FTS5 evaluates it. */
export interface QueryPhrase {
  /** The FTS5 string for the MATCH expression, e.g. `"docker-compose"*`. */
  match: string;
  /** Index terms of the word; more than one means a phrase of adjacent terms. */
  terms: string[];
  /** Whether the last term matches as a prefix. */
  isPrefix: boolean;
}

/**
 * How many phrases of one query may match at the same place in a text. Ranking
 * visits every match of every phrase, so words that repeat or extend each other
 * multiply the work without narrowing the result.
 */
const MAX_OVERLAPPING_PHRASES = 4;

/** Whether `term` (a prefix or not) accepts every token that `other` accepts. */
function acceptsAll(
  term: string,
  isPrefix: boolean,
  other: string,
  otherIsPrefix: boolean,
): boolean {
  return isPrefix ? other.startsWith(term) : other === term && !otherIsPrefix;
}

/** Whether `phrase` matches wherever `other` does, e.g. `doc*` and `docker-compose*`. */
function isStartOf(phrase: QueryPhrase, other: QueryPhrase): boolean {
  const last = phrase.terms.length - 1;
  const otherLast = other.terms.length - 1;
  if (last > otherLast) return false;
  return phrase.terms.every((term, i) =>
    acceptsAll(
      term,
      phrase.isPrefix && i === last,
      other.terms[i],
      other.isPrefix && i === otherLast,
    ),
  );
}

/**
 * Drop the shortest of the phrases that would match at the same place, beyond
 * `MAX_OVERLAPPING_PHRASES`. All phrases that match at one place are starts of
 * the longest one, so this bounds them everywhere. Phrases are AND-combined and
 * a dropped one is the start of a kept one, so the hits stay the same.
 */
export function limitOverlappingPhrases(phrases: QueryPhrase[]): QueryPhrase[] {
  if (phrases.length <= MAX_OVERLAPPING_PHRASES) return phrases;
  const length = (phrase: QueryPhrase) => phrase.terms.join('').length;
  /** Kept phrases, with the number of kept phrases stacked on top of each. */
  const kept = new Map<QueryPhrase, number>();
  // Longest first: a phrase can only be the start of one that is at least as long.
  for (const phrase of [...phrases].sort((a, b) => length(b) - length(a))) {
    let depth = 0;
    for (const [other, otherDepth] of kept) {
      if (otherDepth >= depth && isStartOf(phrase, other)) depth = otherDepth + 1;
    }
    if (depth < MAX_OVERLAPPING_PHRASES) kept.set(phrase, depth);
  }
  return phrases.filter((phrase) => kept.has(phrase));
}
