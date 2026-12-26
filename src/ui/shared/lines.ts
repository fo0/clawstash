import { blocksOf } from '../diff/blocks';

/** The line `at` stands in, from 1. */
export function lineAt(text: string, at: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

/** Where line `line` starts, from 1; past the last line that one. */
export function startOf(text: string, line: number): number {
  let at = 0;
  for (let n = 1; n < line; n++) {
    const next = text.indexOf('\n', at);
    if (next < 0) return at;
    at = next + 1;
  }
  return at;
}

// === Line ends ===

/** A text as a field holds it: whatever ends its lines, there it is "\n". */
export const withPlainEnds = (text: string): string =>
  text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text;

const END = /\r\n|\r|\n/g;

/** What most lines end with; of two the one that comes first. */
function mainEnd(text: string): string {
  const count = new Map<string, number>();
  for (const [end] of text.matchAll(END)) count.set(end, (count.get(end) ?? 0) + 1);
  return [...count].reduce((most, it) => (it[1] > most[1] ? it : most), ['\n', 0])[0];
}

/** The place in the text for one in the field. */
function placeOf(text: string, at: number): number {
  let more = 0;
  for (let i = text.indexOf('\r'); i >= 0 && i - more < at; i = text.indexOf('\r', i + 1)) {
    if (text[i + 1] === '\n') more++;
  }
  return at + more;
}

/** A lone "\r" and a "\n" that meet would become one line end. */
const join = (a: string, b: string) =>
  a.endsWith('\r') && b.startsWith('\n') ? `${a}\r${b}` : a + b;

/**
 * What was written in a field, with the line ends of the text it was filled
 * from: untouched lines keep theirs, new ones get the one most lines have.
 */
export function keepEnds(old: string, written: string): string {
  if (!old.includes('\r')) return written;
  const field = withPlainEnds(old);
  const most = Math.min(field.length, written.length);
  let head = 0;
  while (head < most && field.charCodeAt(head) === written.charCodeAt(head)) head++;
  let tail = 0;
  while (
    tail < most - head &&
    field.charCodeAt(field.length - 1 - tail) === written.charCodeAt(written.length - 1 - tail)
  ) {
    tail++;
  }
  const [from, to] = [placeOf(old, head), placeOf(old, field.length - tail)];
  const put = written.slice(head, written.length - tail);
  const before = old.slice(0, from);
  const after = old.slice(to);
  if (!put.includes('\n')) return join(join(before, put), after);

  const ends = old.slice(from, to).match(END) ?? [];
  const now = put.split('\n');
  const known: (string | undefined)[] = [];
  let [i, k] = [0, 0];
  const pair = (n: number) => {
    for (let x = 0; x < n; x++) known[k + x] = ends[i + x];
  };
  for (const { from: at, less, to: into, plus } of [
    ...blocksOf(field.slice(head, field.length - tail).split('\n'), now),
    { from: ends.length + 1, less: 0, to: now.length, plus: 0 },
  ]) {
    pair(at - i);
    [i, k] = [at, into];
    pair(Math.min(less, plus));
    [i, k] = [at + less, into + plus];
  }
  const main = mainEnd(old);
  const inside = now.reduce((all, line, n) => join(all, known[n - 1] ?? main) + line);
  return join(join(before, inside), after);
}
