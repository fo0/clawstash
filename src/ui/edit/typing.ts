import type { Edit } from './history';

const INDENT = '  ';
const PAIRS: Record<string, string> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '"': '"',
  "'": "'",
  '`': '`',
};
/** What a list or quote starts its lines with. */
const ITEM = /^(\s*)(?:([-*+] )(\[[ xX]\] )?|(\d+)([.)] )|(> ))/;

/** Text put in at the caret, or over what is selected. */
export function insert(text: string, start: number, end: number, put: string): Edit {
  const at = start + put.length;
  return { text: text.slice(0, start) + put + text.slice(end), start: at, end: at };
}

/** Moves the selected lines in or out. */
function shiftLines(text: string, start: number, end: number, back: boolean): Edit | null {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  // A selection that ends at the start of a line does not mean that line.
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const next = text.indexOf('\n', last);
  const to = next < 0 ? text.length : next;
  const lines = text.slice(from, to).split('\n');
  const moved = lines.map((line) => {
    if (!back) return line ? INDENT + line : line;
    return line.replace(/^(?: {1,2}|\t)/, '');
  });
  const put = moved.join('\n');
  const grown = put.length - (to - from);
  if (grown === 0) return null;
  const first = moved[0]!.length - lines[0]!.length;
  return {
    text: text.slice(0, from) + put + text.slice(to),
    start: Math.max(from, start + first),
    end: Math.max(from, end + grown),
  };
}

/** A new line goes on with the indent, in Markdown also with the list; an empty item ends it. */
function newLine(text: string, at: number, markdown: boolean): Edit | null {
  const from = text.lastIndexOf('\n', at - 1) + 1;
  const line = text.slice(from, at);
  const item = markdown ? ITEM.exec(line) : null;
  if (item) {
    if (line === item[0]) return insert(text, from, at, '');
    const [, indent, bullet, box, number, dot, quote] = item;
    const mark = number
      ? `${Number(number) + 1}${dot}`
      : bullet
        ? bullet + (box ? '[ ] ' : '')
        : quote;
    return insert(text, at, at, `\n${indent}${mark}`);
  }
  const indent = /^[ \t]+/.exec(line)?.[0];
  return indent ? insert(text, at, at, `\n${indent}`) : null;
}

interface Key {
  key: string;
  shiftKey: boolean;
}

/** What a key does beyond the browser's own way of typing; null leaves it to the browser. */
export function typed(
  { key, shiftKey }: Key,
  text: string,
  start: number,
  end: number,
  markdown = false,
): Edit | null {
  if (key === 'Tab') {
    const before = text.slice(text.lastIndexOf('\n', start - 1) + 1, start);
    // Right behind the bullet it is the item that moves in.
    const item = markdown && ITEM.exec(before)?.[0] === before && before !== '';
    if (!shiftKey && start === end && !item) return insert(text, start, end, INDENT);
    return shiftLines(text, start, end, shiftKey);
  }
  if (key === 'Enter' && start === end && !shiftKey) return newLine(text, start, markdown);
  if (key === 'Backspace' && start === end) {
    const line = text.slice(text.lastIndexOf('\n', start - 1) + 1, start);
    // Only within an indent: behind a word one blank is one blank.
    if (/^ +$/.test(line) && line.length >= 2) return insert(text, start - 2, start, '');
    return null;
  }
  const close = Object.hasOwn(PAIRS, key) ? PAIRS[key] : undefined;
  if (close && start !== end) {
    const put = key + text.slice(start, end) + close;
    return { text: text.slice(0, start) + put + text.slice(end), start: start + 1, end: end + 1 };
  }
  return null;
}
