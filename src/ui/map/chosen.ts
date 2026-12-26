import type { Tie } from '../../knowledge-types';
import { plateFor, reasonOnSign, tagFor, type OnSign, type Plate } from './reasonPlaces';
import type { Box } from './layout';
import type { Placed, Plan } from './plan';
import { groupsOf, reasonsOf, type Group, type Reason } from './reasons';
import { spotsOf } from './spots';
import type { Measure } from './words';

/** One stash is pointed at or has the focus: what belongs to it, and where the reasons stand. */
export interface Tag extends Box {
  id: string;
  why: string;
}
/** How a sign stands to the chosen stash, and which names on it belong there. */
export interface Mood {
  mood: 'on' | 'lit' | 'mp-half' | 'dim';
  lit: ReadonlySet<string>;
  /** The chosen one is a name on this sign. */
  chosen?: string;
}
export interface Chosen {
  id: string;
  reasons: Map<string, Reason>;
  moods: Map<string, Mood>;
  onSign: Map<string, OnSign>;
  tags: Tag[];
  /** The reasons of the names without a sign: on a plate, or in the row above the map. */
  plate: Plate | null;
  row: Group[];
}

function moodOf({ sign, look }: Placed, id: string, reasons: Chosen['reasons']): Mood {
  const names = look.leaves.flat().map(({ key }) => key);
  const lit = new Set(names.filter((name) => reasons.has(name)));
  const chosen = names.includes(id) ? id : undefined;
  if (sign.id === id) return { mood: 'on', lit, chosen };
  if (reasons.has(sign.id)) return { mood: 'lit', lit, chosen };
  return { mood: lit.size > 0 || chosen ? 'mp-half' : 'dim', lit, chosen };
}

export function chosenOf(
  id: string,
  plan: Plan,
  related: readonly Tie[] | undefined,
  measure: Measure,
): Chosen {
  const { data, frame, signs, paths } = plan;
  const reasons = reasonsOf(id, data, related);
  const lit = paths.filter(({ a, b }) => a === id || b === id);
  const boxes = signs.map(({ box }) => box);
  const onSign = new Map<string, OnSign>();
  const tags: Tag[] = [];
  const without = new Set(reasons.keys());
  for (const { sign, look, box } of signs) {
    const why = reasons.get(sign.id)?.why;
    if (why === undefined) continue;
    without.delete(sign.id);
    const names = [...sign.leaves.map((leaf) => leaf.id)];
    const keepNames = names.some((name) => name === id || reasons.has(name));
    const place = reasonOnSign(why, look, frame, keepNames, measure);
    if (place) {
      onSign.set(sign.id, place);
      continue;
    }
    const tag = tagFor(why, box, [...boxes, ...tags], lit, frame, measure);
    if (tag) tags.push({ ...tag, id: sign.id, why });
    else without.add(sign.id);
  }

  const groups = groupsOf([...without].map((other) => reasons.get(other)!));
  const spots = spotsOf(plan);
  const at = spots.find((spot) => spot.key === id);
  const home = at?.of ? spots.find((spot) => spot.key === at.of) : at;
  // From the foot the plate stands right above the line, not between the names.
  const from = home && (home.row === undefined ? home : { ...home, y: frame.foot.y, h: 1 });
  const plate =
    from && groups.length > 0
      ? plateFor(groups, from, [...boxes, ...tags], lit, frame, measure)
      : null;
  const moods = new Map(signs.map((placed) => [placed.sign.id, moodOf(placed, id, reasons)]));
  return { id, reasons, moods, onSign, tags, plate, row: plate ? [] : groups };
}
