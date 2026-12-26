import type { QueryPhrase } from './_fts-query';
import { SnippetBuilder } from './_fts-snippet';
import { MARK_CLOSE, MARK_OPEN } from './_search-markers';

// Columns of `stashes_fts` a snippet is built for, with its length in tokens.
// The names double as the keys of `SearchStashItem.snippets`.
const SNIPPET_COLUMNS = [
  ['name', 32],
  ['description', 64],
  ['tags', 32],
  ['filenames', 32],
  ['file_content', 64],
] as const;

type SnippetColumn = (typeof SNIPPET_COLUMNS)[number][0];

export type IndexedTexts = Record<SnippetColumn, string>;
export type Snippets = Partial<Record<SnippetColumn, string>>;

export const SNIPPET_COLUMN_NAMES = SNIPPET_COLUMNS.map(([column]) => column);

/** Snippets for the hits of one search; the work is bounded across all of them. */
export class SnippetFinder {
  private readonly builder: SnippetBuilder;

  constructor(phrases: QueryPhrase[]) {
    this.builder = new SnippetBuilder(phrases, MARK_OPEN, MARK_CLOSE);
  }

  /**
   * Snippets of the columns that contain a match, with the public "**…**"
   * markers; undefined without any.
   */
  find(texts: IndexedTexts): Snippets | undefined {
    const snippets: Snippets = {};
    for (const [column, size] of SNIPPET_COLUMNS) {
      const snippet = texts[column] ? this.builder.build(texts[column], size) : undefined;
      // A match longer than the window can leave the snippet without a marker.
      if (snippet?.includes(MARK_OPEN)) snippets[column] = formatSnippet(snippet);
    }
    return Object.keys(snippets).length > 0 ? snippets : undefined;
  }
}

function formatSnippet(raw: string): string {
  // The snippet text may contain literal "**" that the user typed into their
  // content (markdown bold, `**kwargs`, …). When such literal markers sit
  // directly next to a highlighted match, naively converting the sentinels
  // produces ambiguous output like "****kwargs**" (#75). Strip the user's
  // literal "**" first so the only "**" left are the genuine highlight markers,
  // then apply the public markers. Single match-marker chars the user typed are
  // harmless and left untouched. The sentinels themselves cannot appear in user
  // content (private-use Unicode + stripped from queries), so this only ever
  // removes user-authored "**".
  return raw.replaceAll('**', '').replaceAll(MARK_OPEN, '**').replaceAll(MARK_CLOSE, '**');
}
