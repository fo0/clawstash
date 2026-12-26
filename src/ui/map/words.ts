/**
 * Text in lines of known width: a sign is as large as its words, so the words
 * are broken here and not by the browser. Pure, the widths come from `Measure`.
 */
export interface Type {
  size: number;
  weight: number;
  /** Letter spacing in em. */
  tight?: number;
}
export type Measure = (text: string, type: Type) => number;

export interface Wrapped {
  lines: string[];
  /** The text goes on behind the last line, which ends with "…". */
  cut: boolean;
  /** A word was longer than a line. */
  broken: boolean;
}

/** After a space, but not before a lone dot or dash, and after a hyphen or slash between letters. */
const BREAKS = /(?<=\s)(?![·|–—-]\s)|(?<=\p{L}[-/])(?=\p{L})/u;

/** The longest start that fits, with "…" behind it, at the end of a word where possible. */
export function shorten(text: string, type: Type, room: number, measure: Measure): string {
  if (measure(text, type) <= room) return text;
  const letters = Array.from(text);
  let fits = 0;
  let over = letters.length;
  while (over - fits > 1) {
    const middle = (fits + over) >> 1;
    if (measure(`${letters.slice(0, middle).join('')}…`, type) <= room) fits = middle;
    else over = middle;
  }
  const start = letters.slice(0, fits).join('');
  const word = letters[fits] === ' ' ? start.length : start.lastIndexOf(' ');
  const end = word > start.length * 0.6 ? word : start.length;
  return `${start.slice(0, end).replace(/[\s,.;:·|–—-]+$/, '')}…`;
}

export function wrap(
  text: string,
  type: Type,
  room: number,
  most: number,
  measure: Measure,
): Wrapped {
  const parts = text.replace(/\s+/g, ' ').trim().split(BREAKS);
  const lines: string[] = [];
  let line = '';
  let used = 0;
  let broken = false;
  const next = () => {
    lines.push(line.trimEnd());
    line = '';
    used = 0;
  };
  for (const part of parts) {
    if (line && used + measure(part.trimEnd(), type) > room) next();
    // A word longer than a line goes on in the next one.
    let rest = part;
    while (measure(rest.trimEnd(), type) > room) {
      const letters = Array.from(rest);
      let count = letters.length - 1;
      while (count > 1 && measure(letters.slice(0, count).join(''), type) > room) count--;
      if (count < 1) break;
      broken = true;
      line = letters.slice(0, count).join('');
      next();
      rest = letters.slice(count).join('');
    }
    line += rest;
    used += measure(rest, type);
  }
  if (line) next();
  if (lines.length <= most) return { lines, cut: false, broken };
  const last = lines.slice(most - 1).join(' ');
  return {
    lines: [...lines.slice(0, most - 1), shorten(last, type, room, measure)],
    cut: true,
    broken,
  };
}

/** The same number of lines, but about equally long: a sign hugs its words. */
export function balance(
  text: string,
  type: Type,
  room: number,
  most: number,
  measure: Measure,
): Wrapped {
  let best = wrap(text, type, room, most, measure);
  if (best.cut || best.broken || best.lines.length < 2) return best;
  let narrow = room / 2;
  let wide = room;
  while (wide - narrow > 3) {
    const middle = (narrow + wide) / 2;
    const tried = wrap(text, type, middle, best.lines.length, measure);
    if (tried.cut || tried.broken) narrow = middle;
    else [best, wide] = [tried, middle];
  }
  return best;
}

export const widest = (lines: readonly string[], type: Type, measure: Measure): number =>
  Math.max(0, ...lines.map((line) => measure(line, type)));

/** Things of known width in rows, each with its place in the row. */
export function flow<T extends { width: number }>(
  items: readonly T[],
  room: number,
  gap: number,
): (T & { x: number })[][] {
  const rows: (T & { x: number })[][] = [];
  let x = 0;
  for (const item of items) {
    if (rows.length === 0 || x + item.width > room) {
      rows.push([]);
      x = 0;
    }
    rows.at(-1)!.push({ ...item, x });
    x += item.width + gap;
  }
  return rows;
}
