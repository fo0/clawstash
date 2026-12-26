import { boxOf, pathsOf, type Box, type Frame, type Path } from './layout';
import { footOf, type FootItem } from './footer';
import { lookOf, type Look } from './look';
import type { MapData, SignData } from './model';
import type { Measure } from './words';

/** The whole picture at rest: what each sign says, where it stands, which lines can be drawn. */
export interface Placed {
  sign: SignData;
  look: Look;
  box: Box;
}
export interface Plan {
  frame: Frame;
  data: MapData;
  signs: Placed[];
  paths: Path[];
  foot: (FootItem & { x: number })[][];
  /** All that can be focused, signs first. */
  keys: string[];
}

export function planOf(data: MapData, frame: Frame, measure: Measure): Plan {
  const reasons = new Map<string, string[]>();
  const note = (id: string, why: string) => reasons.set(id, [...(reasons.get(id) ?? []), why]);
  for (const { a, b, why, why_back } of data.lines) {
    note(b, why);
    note(a, why_back);
  }
  const signs = data.signs.map((sign): Placed => {
    const look = lookOf(sign, frame, reasons.get(sign.id) ?? [], measure);
    return { sign, look, box: boxOf(frame, sign.cell, look.w, look.h) };
  });
  const foot = footOf(data.foot, 'Not on the map', frame, measure);

  const keys = [
    ...signs.map(({ sign }) => sign.id),
    ...signs.flatMap(({ look }) => look.leaves.flat().flatMap(({ stash }) => stash?.id ?? [])),
    ...foot.flat().flatMap(({ key }) => (key === 'title' ? [] : key)),
  ];
  const boxes = new Map(signs.map(({ sign, box }) => [sign.id, box]));
  return { frame, data, signs, paths: pathsOf(data.lines, boxes), foot, keys };
}
