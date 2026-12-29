import type { ChangedValue } from '../../knowledge-types';
import { count } from '../shared/count';
import type { Frame } from './layout';
import { bold, NEW, valueItem } from './look';
import type { Small } from './model';
import { flow, shorten, type Measure } from './words';

export interface FootItem {
  key: string;
  text: string;
  width: number;
  stash?: Small;
  value?: ChangedValue;
}
/** The gaps at the foot, as in map.css. */
const FOOT_GAP = 16;
/** A long name must not take a whole line. */
const FOOT_NAME = 260;
/** Left and right of the words on a white one, and before its value. */
const FOOT_PAD = 6;
const FOOT_VALUE_GAP = 8;

/** The names at the foot in the lines there are, then how many more. */
export function footOf(
  { items, more, ended }: { items: Small[]; more: number; ended: number },
  title: string,
  { width, edge, foot }: Frame,
  measure: Measure,
): (FootItem & { x: number })[][] {
  const { type } = foot;
  const all = items.map((stash): FootItem => {
    const { change } = stash;
    const text = shorten(stash.sign, bold(type, change ? 700 : 400), FOOT_NAME, measure);
    const name = measure(text, bold(type, change ? 700 : 400));
    if (!change) return { key: stash.id, text, stash, width: name };
    const value =
      change.kind === 'new'
        ? { key: 'new', label: '', old: '', now: NEW.trim(), width: measure('New', bold(type)) }
        : change.values[0] && valueItem(change.values[0], 0, type, FOOT_NAME, measure);
    const extra = value ? value.width + FOOT_VALUE_GAP : 0;
    return { key: stash.id, text, stash, value, width: name + extra + FOOT_PAD * 2 };
  });
  const words = (key: string, text: string, weight: number): FootItem => ({
    key,
    text,
    width: measure(text, bold(type, weight)),
  });
  const make = (shown: number) => {
    const others = all.length - shown + more;
    return flow(
      [
        words('title', title, 700),
        ...all.slice(0, shown),
        ...(others ? [words('more', `+${count(others)}`, 600)] : []),
        ...(ended ? [words('ended', `${count(ended)} ended`, 400)] : []),
      ],
      width - edge * 2,
      FOOT_GAP,
    );
  };
  if (all.length + more + ended === 0) return [];
  let shown = all.length;
  while (shown > 0 && make(shown).length > foot.rows) shown--;
  return make(shown);
}
