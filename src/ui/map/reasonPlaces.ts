import { hits, within, type Box, type Frame, type Path } from './layout';
import { bold, type Look } from './look';
import type { Group } from './why';
import { widest, wrap, type Measure, type Type } from './words';

/**
 * Reasons while a stash is chosen. On a sign the reason takes the place of the
 * sentence; one without that room gets it on a tag beside it; the names without
 * a sign stand together on a plate near the chosen one. Pure.
 */
export const REASON: Type = { size: 12.5, weight: 600 };
const TAG = { pad: 9, h: 18 };
const PLATE = { x: 8, y: 4, line: 17 };
/** How far from the chosen one a plate still belongs to it. */
const REACH = 24;

export interface OnSign {
  lines: string[];
  /** It takes the place of the names too. */
  overNames: boolean;
}

/** Null when the sign shows its name only. */
export function reasonOnSign(
  why: string,
  look: Look,
  frame: Frame,
  keepNames: boolean,
  measure: Measure,
): OnSign | null {
  const { body, pad } = frame;
  const type = bold(body, 600);
  const room = look.w - pad.x * 2 + 6;
  const inBody = Math.floor((look.bodyHeight + 2) / body.line);
  const inAll = Math.floor((look.h - look.bodyTop - 3) / body.line);
  const overNames = wrap(why, type, room, 9, measure).lines.length > inBody;
  const most = overNames && !keepNames ? inAll : inBody;
  if (most < 1) return null;
  return { lines: wrap(why, type, room, most, measure).lines, overNames: overNames && !keepNames };
}

/** A place for a tag above or below a sign, on no other sign and on no lit line if possible. */
export function tagFor(
  why: string,
  box: Box,
  taken: readonly Box[],
  lit: readonly Path[],
  frame: Frame,
  measure: Measure,
): Box | null {
  const w = Math.ceil(measure(why, REASON)) + TAG.pad * 2;
  const { h } = TAG;
  const places = [box.y + box.h, box.y - h].flatMap((y) =>
    [box.x, box.x + box.w - w, box.x + (box.w - w) / 2].map((x) => ({
      ...{ x: Math.max(9, Math.min(frame.width - w - 9, x)), y, w, h },
    })),
  );
  const crossed = (place: Box) => lit.filter(({ from, to }) => within(from, to, place, 3) > 2);
  return (
    places
      .filter(({ y }) => y >= 0 && y + h <= frame.foot.y)
      .filter((place) => !taken.some((other) => other !== box && hits(place, other)))
      .sort((a, b) => crossed(a).length - crossed(b).length)[0] ?? null
  );
}

export interface PlateLine {
  names: string;
  why: string;
}
export interface Plate extends Box {
  lines: PlateLine[];
}

function plateOf(groups: readonly Group[], room: number, measure: Measure) {
  const [strong, plain] = [bold(REASON), bold(REASON, 500)];
  const lines: PlateLine[] = [];
  for (const { names, why } of groups) {
    const wrapped = wrap(names.join(', '), strong, room, 9, measure);
    const whys = wrap(why, plain, room, 9, measure);
    if (wrapped.broken || whys.broken) return null;
    const own = wrapped.lines.map((text) => ({ names: text, why: '' }));
    const last = own.at(-1)!;
    if (measure(`${last.names} `, strong) + measure(why, plain) <= room) last.why = why;
    else own.push(...whys.lines.map((text) => ({ names: '', why: text })));
    lines.push(...own);
  }
  const width = (line: PlateLine) =>
    widest(line.names ? [`${line.names} `] : [], strong, measure) + measure(line.why, plain);
  return {
    lines,
    w: Math.ceil(Math.max(...lines.map(width))) + PLATE.x * 2 + 1,
    h: lines.length * PLATE.line + PLATE.y * 2,
  };
}

/** The nearest free place around the chosen one: on no sign, no tag and no lit line. */
export function plateFor(
  groups: readonly Group[],
  from: Box,
  taken: readonly Box[],
  lit: readonly Path[],
  frame: Frame,
  measure: Measure,
): Plate | null {
  const near = taken.filter((box) => hits(box, from, REACH + 160));
  const bottom = frame.foot.y;
  let best: Plate | null = null;
  let bestCost = Infinity;
  for (const room of [460, 380, 310, 260, 220, 185, 155, 130]) {
    const plate = plateOf(groups, room, measure);
    if (!plate) continue;
    const { w, h, lines } = plate;
    const xs = [from.x, from.x + from.w - w, from.x + from.w + 5, from.x - w - 5];
    const ys = [from.y + from.h + 4, from.y - h - 4, from.y, from.y + from.h - h, 1];
    xs.push(
      frame.edge,
      frame.width - frame.edge - w,
      ...near.flatMap((it) => [it.x + it.w + 5, it.x - w - 5]),
    );
    ys.push(bottom - h - 3, ...near.flatMap((it) => [it.y + it.h + 4, it.y - h - 4]));
    for (const x of xs) {
      if (x < 8 || x + w > frame.width - 8) continue;
      for (const y of ys) {
        if (y < 1 || y + h > bottom) continue;
        const place = { x, y, w, h };
        const away = Math.hypot(
          Math.max(0, from.x - x - w, x - from.x - from.w),
          Math.max(0, from.y - y - h, y - from.y - from.h),
        );
        const cost = away + lines.length * 2;
        if (away > REACH || cost >= bestCost) continue;
        if (taken.some((box) => hits(place, box, 3))) continue;
        if (lit.some((line) => within(line.from, line.to, place, 3) > 0)) continue;
        [best, bestCost] = [{ ...place, lines }, cost];
      }
    }
  }
  return best;
}
