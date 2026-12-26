/**
 * Highlighted code, line by line.
 *
 * A whole file is highlighted with Prism in one pass; to number and mark its
 * lines, the result is split at every newline.
 *
 * Prism emits tokens that span several lines (block comments, template
 * strings, multi-line strings). A naive split would leave a line with an
 * unclosed `<span>` and the next one with a stray `</span>`, so the splitter
 * tracks the open tags: each line is closed where it ends and the same tags
 * are re-opened at the start of the next one. The token colour therefore
 * carries over the line break exactly as before.
 *
 * Input is Prism output or `escapeHtml` output: text is entity-escaped, so a
 * literal `<` or `>` never appears outside a tag and `\n` never appears inside
 * one. No content is unescaped.
 */

const TOKEN_RE = /<\/[^>]*>|<[^>]*>|\n/g;
const TAG_NAME_RE = /^<([a-zA-Z][a-zA-Z0-9-]*)/;

/**
 * Split highlighted HTML into one balanced HTML fragment per source line.
 * A trailing newline does not produce an empty last line — a file saved with
 * a final newline has as many lines as an editor shows for it.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  // Open tags, outermost first: the full opening tag (to re-open it on the
  // next line) and its name (to close it at the end of this one).
  const open: { tag: string; name: string }[] = [];
  let current = '';
  let last = 0;
  // Whether the line at hand holds anything but tags.
  let hasText = false;

  for (const match of html.matchAll(TOKEN_RE)) {
    const token = match[0];
    hasText ||= match.index > last;
    current += html.slice(last, match.index);
    last = match.index + token.length;

    if (token === '\n') {
      const closers = open
        .slice()
        .reverse()
        .map((t) => `</${t.name}>`)
        .join('');
      lines.push(current + closers);
      current = open.map((t) => t.tag).join('');
      hasText = false;
    } else if (token.startsWith('</')) {
      open.pop();
      current += token;
    } else {
      const name = TAG_NAME_RE.exec(token)?.[1] ?? 'span';
      // Self-closing or void tags would never see a closer; Prism emits none,
      // but do not let one corrupt the stack if it ever does.
      if (!token.endsWith('/>')) open.push({ tag: token, name });
      current += token;
    }
  }
  hasText ||= html.length > last;
  current += html.slice(last);
  if (hasText || lines.length === 0) lines.push(current);
  return lines;
}
