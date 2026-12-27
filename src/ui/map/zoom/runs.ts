import type { Look } from '../look';
import type { Lettering } from '../layout';
import type { Measure } from '../words';

/**
 * The name of a sign in the pieces that stay together at every size. In larger
 * letters it may take two lines; its words then glide there, instead of two
 * names in different lines fading through each other. Pure.
 */
export interface Run {
  /** The same words in the same order have the same key at every size. */
  key: string;
  text: string;
  lettering: Lettering;
  x: number;
  line: number;
}
type Name = Pick<Look, 'name' | 'lettering'>;

const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufefc]/;
const bare = (text: string) => text.replace(/\s/g, '');

/** For each of these names, all of one sign, its pieces. */
export function runsOf(names: readonly Name[], measure: Measure): Run[][] {
  // Where any of them has the end of a line, counted without spaces.
  const cuts = new Map<string, Set<number>>();
  for (const { name } of names) {
    const whole = bare(name.join(''));
    const ends = cuts.get(whole) ?? new Set();
    cuts.set(whole, ends);
    let end = 0;
    for (const line of name) ends.add((end += bare(line).length));
  }
  return names.map(({ name, lettering }) => {
    const whole = bare(name.join(''));
    const ends = cuts.get(whole)!;
    // The browser sets the order of the words there: a line stays whole.
    const isPlain = !RIGHT_TO_LEFT.test(whole);
    const runs: Run[] = [];
    let count = 0;
    name.forEach((text, line) => {
      let from = 0;
      const put = (to: number) => {
        const [before, run] = [text.slice(0, from), text.slice(from, to)];
        const start = run.length - run.trimStart().length;
        runs.push({
          key: isPlain ? `${whole} ${count - bare(run).length}` : `${text} ${line}`,
          text: run.trim(),
          lettering,
          x: from + start > 0 ? measure(before + run.slice(0, start), lettering) : 0,
          line,
        });
        from = to;
      };
      for (let at = 0; at < text.length; at++) {
        if (/\s/.test(text[at]!)) continue;
        count++;
        const isEnd = !text.slice(at + 1).trim();
        if (isEnd || (isPlain && ends.has(count))) put(at + 1);
      }
    });
    return runs;
  });
}
