import type { Tie } from '../../knowledge-types';
import type { MapData } from './model';

/** Why stashes belong together, in words. Pure. */
export interface Reason {
  id: string;
  sign: string;
  why: string;
  ended: boolean;
}

/**
 * What belongs to a stash. `related` is the whole answer of the server; until it
 * is there the map already knows the lines and the names on the sign.
 */
export function reasonsOf(id: string, { signs, lines }: MapData, related?: readonly Tie[]) {
  const found = new Map<string, Reason>();
  const add = (reason: Reason) => {
    if (reason.id !== id && !found.has(reason.id)) found.set(reason.id, reason);
  };
  related?.forEach(({ id, sign, why, ended }) => add({ id, sign, why, ended }));
  const known = new Map(signs.map((sign) => [sign.id, sign.sign]));
  for (const { a, b, why, why_back } of lines) {
    const other = a === id ? b : b === id ? a : '';
    const sign = known.get(other);
    if (sign) add({ id: other, sign, why: a === id ? why : why_back, ended: false });
  }
  return found;
}

/** Reasons in words, those that say the same together: "Ghost, Hugo named here". */
export interface Group {
  names: string[];
  why: string;
}
export function groupsOf(reasons: Iterable<Reason>): Group[] {
  const groups = new Map<string, Group>();
  for (const { sign, why, ended } of reasons) {
    const text = ended ? `ended, ${why}` : why;
    const group = groups.get(text) ?? { names: [], why: text };
    group.names.push(sign);
    groups.set(text, group);
  }
  return [...groups.values()];
}
