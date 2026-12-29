import type { ChangedValue } from '../../knowledge-types';
import { count } from '../shared/count';
import type { Frame, Lettering } from './layout';
import type { SignData, Small } from './model';
import { balance, flow, shorten, widest, wrap, type Measure, type Type } from './words';

/**
 * What a sign says. It has the room of its cell and no more, whatever its
 * neighbours do: of all it could say, the most that fits is taken. Pure.
 */
export interface ValueItem extends ChangedValue {
  key: string;
  width: number;
}
export interface LeafItem {
  key: string;
  text: string;
  width: number;
  stash?: Small;
  hot?: boolean;
}
type Placed<T> = T & { x: number };

export interface Look {
  w: number;
  h: number;
  name: string[];
  lettering: Lettering;
  values: Placed<ValueItem>[][];
  text: string[];
  /** Part of what could be said is only in the tooltip. */
  cut: boolean;
  /** From the top of the sign. */
  bodyTop: number;
  bodyHeight: number;
  leaves: Placed<LeafItem>[][];
  leavesTop: number;
  leavesLeft: number;
}

/** Between two values and within one, as in `.t-values`. */
const VALUE_GAP = 12;
const PART_GAP = 5;
/** Between two names on a sign, as in map.css. */
const LEAF_GAP = 11;
const VALUE_ROWS = 3;
/** From this size on there is room for the values and the state. */
const BOTH_FROM = 1.05;
export const NEW = 'New ';

export const bold = (type: Type, weight = 700): Type => ({ ...type, weight });

/** "Upload 10 → 64 MB", cut from the least telling part on. */
export function valueItem(
  value: ChangedValue,
  at: number,
  type: Type,
  room: number,
  measure: Measure,
): ValueItem {
  const part = (text: string, weight: number) =>
    text ? measure(text, bold(type, weight)) + PART_GAP : 0;
  const width = ({ label, old, now }: ChangedValue) =>
    part(label, 400) + part(old, 500) + part(now, 700) - PART_GAP;
  const make = (shown: ChangedValue): ValueItem => ({
    ...shown,
    key: `${at}`,
    width: width(shown),
  });
  if (width(value) <= room) return make(value);
  // "ai.example.com · Upload": the column says what it is about.
  const label = value.label.split(' · ').at(-1)!;
  const forLabel = room - width({ ...value, label: '' }) - PART_GAP;
  if (forLabel > type.size * 3) {
    return make({ ...value, label: shorten(label, type, forLabel, measure) });
  }
  if (width({ ...value, label: '' }) <= room) return make({ ...value, label: '' });
  return make({ label: '', old: '', now: shorten(value.now, bold(type), room, measure) });
}

interface Body {
  values: Placed<ValueItem>[][];
  text: string[];
  cut: boolean;
  /** What is lost by saying no more than this; the smallest loss that fits wins. */
  loss: number;
}

function bodiesOf(sign: SignData, frame: Frame, room: number, measure: Measure): Body[] {
  const { body, scale } = frame;
  const { change, state } = sign;
  const none = { values: [], text: [], cut: false };
  const isNew = change?.kind === 'new';
  const said = isNew ? NEW + state : state;
  const texts: Body[] = [];
  if (said.trim()) {
    // "New" is bold, so its line is a little longer than measured here.
    const inner = isNew ? room - 3 : room;
    const whole = balance(said, body, inner, 3, measure);
    if (!whole.cut) texts.push({ ...none, text: whole.lines, loss: 0 });
    if (whole.cut || whole.lines.length > 2) {
      texts.push({
        ...none,
        text: wrap(said, body, inner, 2, measure).lines,
        cut: true,
        loss: 0.2,
      });
    }
    const one = wrap(said, body, inner, 1, measure);
    if (one.cut) texts.push({ ...none, text: one.lines, cut: true, loss: 0.9 });
  }
  const values = change?.values ?? [];
  if (!change || values.length === 0) {
    return [...texts, { ...none, cut: !!said.trim(), loss: change ? 1.6 : 1 }];
  }
  const items = values.map((value, at) => valueItem(value, at, body, room, measure));
  const others = (more: number): ValueItem[] => {
    const now = `+${count(more)}`;
    return more > 0
      ? [{ key: 'more', label: now, old: '', now: '', width: measure(now, body) }]
      : [];
  };
  const all = flow([...items, ...others(change.more)], room, VALUE_GAP);
  const bodies: Body[] = [];
  if (all.length <= VALUE_ROWS) {
    const text = texts.find(({ cut }) => !cut)?.text;
    if (text && scale > BOTH_FROM) bodies.push({ ...none, values: all, text, loss: -0.25 });
    bodies.push({ ...none, values: all, cut: scale > BOTH_FROM, loss: 0 });
  }
  for (let most = all.length <= VALUE_ROWS ? all.length - 1 : VALUE_ROWS; most > 0; most--) {
    // As many as fit in so many rows, with the number of the others behind them.
    for (let shown = items.length; shown > 0; shown--) {
      const rows = flow(
        [...items.slice(0, shown), ...others(change.more + items.length - shown)],
        room,
        VALUE_GAP,
      );
      if (rows.length > most) continue;
      bodies.push({ ...none, values: rows, cut: true, loss: 0.8 - most * 0.1 });
      break;
    }
  }
  return [...bodies, { ...none, cut: true, loss: 6 }];
}

interface Names {
  rows: Placed<LeafItem>[][];
  /** Behind the last word of the name instead of under the body. */
  beside: number;
  loss: number;
}

function namesOf(
  sign: SignData,
  frame: Frame,
  room: number,
  nameEnd: number,
  measure: Measure,
): Names[] {
  const { leaves, more, moreChanged, ended } = sign;
  const { small, isClose } = frame;
  const none: Names = { rows: [], beside: 0, loss: 0 };
  if (leaves.length + more + ended === 0) return [none];
  const item = (key: string, text: string, stash?: Small, hot = !!stash?.change): LeafItem => {
    const type = bold(small, hot ? 700 : 400);
    const shown = shorten(text, type, room, measure);
    return { key, text: shown, stash, hot, width: measure(shown, type) };
  };
  const make = (shown: number): LeafItem[] => {
    const rest = leaves.slice(shown);
    const others = rest.length + more;
    return [
      ...leaves.slice(0, shown).map((leaf) => item(leaf.id, leaf.sign, leaf)),
      ...(others
        ? [
            item(
              'more',
              `+${count(others)}`,
              undefined,
              moreChanged || rest.some((it) => it.change),
            ),
          ]
        : []),
      ...(ended ? [item('ended', `${count(ended)} ended`)] : []),
    ];
  };
  const found: Names[] = [];
  // How it stands comes first where there is no room for both: the names are a number then.
  const isNumber = isClose && !!(sign.state || sign.change);
  for (const most of isNumber ? [] : [2, 1]) {
    for (let shown = leaves.length; shown > 0; shown--) {
      const rows = flow(make(shown), room, LEAF_GAP);
      if (rows.length > most) continue;
      const share = shown / (leaves.length + (more ? 1 : 0));
      if (most === 1 || rows.length === 2) {
        found.push({ rows, beside: 0, loss: (1 - share) * 0.9 });
      }
      break;
    }
  }
  const [row = []] = flow(make(0), Infinity, LEAF_GAP);
  const end = row.at(-1);
  const hidden = leaves.some(({ change }) => change);
  if (end && nameEnd + 9 + end.x + end.width <= room) {
    found.push({ rows: [row], beside: nameEnd + 9, loss: leaves.length ? 0.86 : 0.12 });
  } else if (leaves.length === 0) {
    found.push({ rows: [row], beside: 0, loss: 0.1 });
  }
  if (hidden && !isNumber)
    for (const it of found) if (it.rows[0]![0]!.key === 'more') it.loss += 1.2;
  return [...found, { ...none, loss: leaves.length ? 2 : 0.5 }];
}

/** `reasons` are those that lines may put on this sign: it is made wide enough for them. */
export function lookOf(
  sign: SignData,
  frame: Frame,
  reasons: readonly string[],
  measure: Measure,
): Look {
  const { body, small, pad, scale, most } = frame;
  const lettering = frame.names[sign.size];
  const room = most.w - pad.x * 2;
  const name = balance(sign.sign, lettering, room, lettering.most, measure);
  const nameWidth = widest(name.lines, lettering, measure);
  const nameHeight = name.lines.length * lettering.line;
  const nameEnd = measure(name.lines.at(-1) ?? '', lettering);
  const names = namesOf(sign, frame, room, nameEnd, measure);

  let best: Look | null = null;
  let bestLoss = Infinity;
  for (const { values, text, cut, loss } of bodiesOf(sign, frame, room, measure)) {
    for (const { rows, beside, loss: lost } of names) {
      const bodyHeight = values.length * (body.line + 1) + text.length * body.line;
      const bodyTop = pad.y + nameHeight + (bodyHeight ? 4 * Math.min(1.2, scale) : 0);
      const under = rows.length > 0 && !beside;
      const leavesTop = beside
        ? pad.y + nameHeight - (lettering.line + small.line) / 2 + lettering.size * 0.09
        : bodyTop + bodyHeight + 4;
      const h = Math.ceil(
        (under ? leavesTop + rows.length * small.line : bodyTop + bodyHeight) + pad.y + 1,
      );
      const fits = h <= most.h;
      // Where nothing fits, the lowest one it is.
      if (fits ? loss + lost >= bestLoss : best && (bestLoss < Infinity || h >= best.h)) continue;
      const ends = (row: { x: number; width: number }[]) => row.at(-1)!.x + row.at(-1)!.width;
      const inner = Math.max(
        nameWidth,
        widest(text, body, measure) + (sign.change?.kind === 'new' ? 3 : 0),
        ...values.map(ends),
        ...rows.map((row) => beside + ends(row)),
        ...reasons.map((why) => Math.min(room, measure(why, bold(body, 600)))),
      );
      best = {
        ...{
          w: Math.min(most.w, Math.ceil(inner) + pad.x * 2 + 1),
          h,
          name: name.lines,
          lettering,
        },
        ...{ values, text, cut: cut || name.cut, bodyTop, bodyHeight },
        ...{ leaves: rows, leavesTop, leavesLeft: pad.x + beside },
      };
      if (fits) bestLoss = loss + lost;
    }
  }
  return best!;
}
