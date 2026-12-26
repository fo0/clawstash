import { patternIn } from '../shared/words';

/** A stored line as one short text to read: without the signs of Markdown and HTML. */

const HTML = /\.(?:html?|svg|xml)$/i;
const MARKDOWN = /\.(?:md|markdown|mdx)$/i;
const LINK = /!?\[([^\]\n]{0,300})\]\([^)\n]{0,600}\)/g;
/** Heading, quote, bullet, check box at the start of a line. */
const LEAD = /^(?:\s*(?:#{1,6}|>|[-*+](?!\S)|\[[ xX]\])\s+)+/;
const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

export function plain(line: string, file: string): string {
  let text = line;
  if (HTML.test(file)) {
    // A line may begin or end within a tag.
    text = text
      .replace(/^[^<>]{0,400}>|<[^<>]{0,2000}(?:>|$)/g, ' ')
      .replace(/&(?:amp|lt|gt|quot|nbsp|#39);/g, (entity) => ENTITIES[entity]!);
  } else if (MARKDOWN.test(file)) {
    text = text.replace(LINK, '$1').replace(/`+|\*\*|__/g, '');
    if (/^\s*\|/.test(text)) {
      const cells = text.split(/(?<!\\)\|/).map((cell) => cell.trim());
      text = cells.filter(Boolean).join(' · ');
    } else {
      text = text.replace(LEAD, '');
    }
  }
  return text.replace(/\s+/g, ' ').trim();
}

/** How much may stand before the first found word, and how much is left of it if it is more. */
const ROOM = 26;
const LEFT = 16;

/** Begins shortly before the first word found, so that it is always in view. */
export function reach(text: string, query: string): string {
  const pattern = patternIn(text, query);
  const at = pattern ? text.search(pattern) : 0;
  if (at <= ROOM) return text;
  const from = at - LEFT;
  const space = text.indexOf(' ', from);
  const start = space >= 0 && space < at ? space + 1 : from;
  return `… ${text.slice(start)}`;
}
