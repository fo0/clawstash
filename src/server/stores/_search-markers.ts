// Marks around a match — Unicode private-use characters that cannot appear in
// legitimate user content. Used internally so we can detect a real match
// without false positives from literal "**" the user typed (markdown bold,
// `**kwargs`, etc.). They never leave the search: snippets replace them with
// the public "**…**" markers, places drop them.
export const MARK_OPEN = '\uE000';
export const MARK_CLOSE = '\uE001';

/** `text` without the marks, `replacement` in place of each. */
export function withoutMarks(text: string, replacement = ''): string {
  return text.replaceAll(MARK_OPEN, replacement).replaceAll(MARK_CLOSE, replacement);
}
