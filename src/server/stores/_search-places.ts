import type Database from 'better-sqlite3';
import type { SearchPlace } from '../db-types';
import type { QueryPhrase } from './_fts-query';
import { SnippetBuilder } from './_fts-snippet';
import { getFtsTokenizer } from './_fts-tokenizer';
import { blankHtmlTags, isHtml, readLines } from './_search-lines';
import { MARK_CLOSE, MARK_OPEN, withoutMarks } from './_search-markers';

const MAX_PLACES = 3;

/**
 * Characters read per search and per stash. The search runs in the one process
 * of the app, so a page of large stashes gets places for its first hits only;
 * the share per stash keeps one huge file from using up everything.
 */
const MAX_CHARS = 2_000_000;
const MAX_CHARS_PER_STASH = 500_000;

/**
 * Lines with a match that are compared, for files with a match in every short
 * line; 25 characters a line and a stash uses up both limits together.
 */
const MAX_LINES = 80_000;
const MAX_LINES_PER_STASH = 20_000;

/** Distinct matches per search whose words are looked up, and their length. */
const MAX_LOOKUPS = 5_000;
const MAX_LOOKUP_LENGTH = 500;

const PASSAGE_LENGTH = 160;
/** How much of a shortened line stands before the match. */
const PASSAGE_LEAD = 50;

const MARKED = new RegExp(`${MARK_OPEN}([^${MARK_CLOSE}]*)${MARK_CLOSE}`, 'g');

interface FileRow {
  filename: string;
  language: string;
  content: string;
}

/** A line that can be shown, with the matches in it and in the headings it follows. */
interface Candidate {
  file: string;
  line: number;
  heading?: string;
  marked: string;
  matches: Set<string>;
}

/**
 * Where in its files a hit holds the words of the query: for the hits of one
 * search, in the order they are shown.
 */
export class PlaceFinder {
  private readonly fileIds: Database.Statement;
  private readonly file: Database.Statement;
  /** The matching of the snippets, so a place is found by the rules of the index. */
  private readonly builder: SnippetBuilder;
  /** The query without repeated words. */
  private readonly phrases: QueryPhrase[];
  /** Which phrases a matched text holds, once looked up. */
  private readonly held = new Map<string, number[]>();
  private charsLeft = MAX_CHARS;
  private linesLeft = MAX_LINES;

  constructor(db: Database.Database, phrases: QueryPhrase[]) {
    // The texts apart from their order: sorting would load all of a stash at once.
    this.fileIds = db
      .prepare(
        `SELECT rowid FROM stash_files
         WHERE stash_id = ? AND encoding IS NOT 'base64' ORDER BY sort_order`,
      )
      .pluck();
    this.file = db.prepare('SELECT filename, language, content FROM stash_files WHERE rowid = ?');
    this.phrases = [...new Map(phrases.map((phrase) => [phrase.match, phrase])).values()];
    this.builder = new SnippetBuilder(this.phrases, MARK_OPEN, MARK_CLOSE);
  }

  /** At most `MAX_PLACES`, best first; undefined when no line holds a word. */
  find(stashId: string): SearchPlace[] | undefined {
    if (this.charsLeft <= 0 || this.linesLeft <= 0) return undefined;
    const candidates = this.candidates(stashId);
    if (candidates.length === 0) return undefined;
    return this.best(candidates).map(({ file, line, heading, marked }) => ({
      file,
      line,
      ...(heading !== undefined && { heading }),
      text: shorten(marked),
    }));
  }

  private candidates(stashId: string): Candidate[] {
    const candidates: Candidate[] = [];
    let left = Math.min(this.charsLeft, MAX_CHARS_PER_STASH);
    const maxLines = Math.min(this.linesLeft, MAX_LINES_PER_STASH);
    // One file at a time, so that only one text is in memory.
    for (const id of this.fileIds.all(stashId)) {
      const file = this.file.get(id) as FileRow | undefined;
      // Gone when another process has changed the stash in between.
      if (!file) continue;
      const content = wholeLines(file.content, left);
      left -= content.length;
      this.charsLeft -= content.length;
      for (const candidate of this.candidatesIn(file, content)) {
        candidates.push(candidate);
        if (candidates.length === maxLines) break;
      }
      if (candidates.length === maxLines) break;
      if (left <= 0 || content.length < file.content.length) break;
    }
    this.linesLeft -= candidates.length;
    return candidates;
  }

  private *candidatesIn(file: FileRow, content: string): Generator<Candidate> {
    const html = isHtml(file);
    const text = withoutMarks(html ? blankHtmlTags(content) : content, ' ');
    // Without a match in the file its lines need no look. Also fills the cache
    // of the builder in one go, which the single lines then use.
    if (this.builder.build(text, 1) === undefined) return;

    // A heading is no passage, so its words go to the first text line of its
    // section: `above` holds the headings that line stands under.
    let above: { level: number; matches: Set<string> }[] = [];
    for (const { number, text: raw, kind, heading, level = 0 } of readLines(file, text)) {
      if (kind === 'skip') continue;
      const line = html ? raw.replace(/\s+/g, ' ') : raw;
      const marked = line ? this.builder.build(line, line.length + 1) : undefined;
      const matches = new Set<string>();
      for (const [, match] of marked?.matchAll(MARKED) ?? []) {
        matches.add(match.slice(0, MAX_LOOKUP_LENGTH));
      }
      if (kind === 'heading') {
        above = above.filter((outer) => outer.level < level);
        above.push({ level, matches });
        continue;
      }
      for (const outer of above) for (const match of outer.matches) matches.add(match);
      above = [];
      if (matches.size === 0) continue;
      yield {
        file: file.filename,
        line: number,
        heading,
        marked: marked ?? line,
        matches,
      };
    }
  }

  // === Ranking ===

  /** The most different words first, then the words that are rarer in this stash. */
  private best(candidates: Candidate[]): Candidate[] {
    const held = this.phrasesPerCandidate(candidates);
    const frequency = new Array<number>(this.phrases.length).fill(0);
    for (const phrases of held) for (const phrase of phrases) frequency[phrase]++;

    const top: { candidate: Candidate; words: number; rarity: number }[] = [];
    candidates.forEach((candidate, i) => {
      let rarity = 0;
      for (const phrase of held[i]) rarity += 1 / frequency[phrase];
      // Stable, so among equals the first line stays first.
      top.push({ candidate, words: held[i].size, rarity });
      top.sort((a, b) => b.words - a.words || b.rarity - a.rarity);
      if (top.length > MAX_PLACES) top.pop();
    });
    return top.map(({ candidate }) => candidate);
  }

  private phrasesPerCandidate(candidates: Candidate[]): Set<number>[] {
    // With a single word every match is one of it.
    if (this.phrases.length === 1) return candidates.map(() => new Set([0]));
    const unknown = new Set<string>();
    for (const { matches } of candidates) {
      for (const match of matches) {
        if (this.held.size + unknown.size >= MAX_LOOKUPS) break;
        if (!this.held.has(match)) unknown.add(match);
      }
    }
    const asked = [...unknown];
    getFtsTokenizer()
      .terms(asked)
      .forEach((terms, i) => this.held.set(asked[i], this.phrasesIn(terms)));
    return candidates.map(
      ({ matches }) => new Set([...matches].flatMap((match) => this.held.get(match) ?? [])),
    );
  }

  private phrasesIn(terms: string[]): number[] {
    return this.phrases.flatMap((phrase, i) =>
      terms.some((_term, at) => holdsAt(terms, at, phrase)) ? [i] : [],
    );
  }
}

function holdsAt(terms: string[], at: number, phrase: QueryPhrase): boolean {
  const last = phrase.terms.length - 1;
  return phrase.terms.every((wanted, i) => {
    const term = terms[at + i];
    if (term === undefined) return false;
    return i === last && phrase.isPrefix ? term.startsWith(wanted) : term === wanted;
  });
}

/** The start of `content` up to `length`, without the line that is cut off. */
function wholeLines(content: string, length: number): string {
  if (content.length <= length) return content;
  const end = content.lastIndexOf('\n', length);
  return content.slice(0, end > 0 ? end : length);
}

/** The line without marks, cut to about `PASSAGE_LENGTH` around the first match. */
function shorten(marked: string): string {
  const trimmed = marked.trim();
  const at = Math.max(0, trimmed.indexOf(MARK_OPEN));
  const text = withoutMarks(trimmed);
  if (text.length <= PASSAGE_LENGTH) return text;

  // Keep the start of the line while the match is well inside of it.
  const fits = at < PASSAGE_LENGTH - PASSAGE_LEAD;
  let start = fits ? 0 : Math.min(at - PASSAGE_LEAD, text.length - PASSAGE_LENGTH);
  let end = start + PASSAGE_LENGTH;
  // Cut between words where one ends nearby, and never inside a character.
  if (start > 0) {
    const space = text.slice(start, at).indexOf(' ');
    if (space >= 0) start += space + 1;
    else if (isLowSurrogate(text, start)) start++;
  }
  if (end < text.length) {
    const space = text.slice(0, end + 1).lastIndexOf(' ');
    if (space > Math.max(at, end - PASSAGE_LEAD)) end = space;
    else if (isLowSurrogate(text, end)) end--;
  }
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

function isLowSurrogate(text: string, at: number): boolean {
  const unit = text.charCodeAt(at);
  return unit >= 0xdc00 && unit <= 0xdfff;
}
