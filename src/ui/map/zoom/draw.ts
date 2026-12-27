import type { Place } from './cast';
import type { Kind, Values } from './score';

/**
 * Values as styles: `transform` and `opacity` only, which the browser puts on
 * the screen without laying out or, once a thing has a layer, painting anything.
 * `home` is where the style sheet of React has it.
 */

/** What the picture is scaled around: the pointer, in the plane. */
export interface Eye {
  x: number;
  y: number;
}
/** How far a sign that goes flies away from the eye, for as much as it grows. */
const FLIGHT = 0.6;

const px = (value: number) => `${Math.round(value * 100) / 100}px`;
const part = (value: number) => Math.round(value * 10_000) / 10_000;

/** The plate of a sign, scaled on its own: the words on it keep their shape. */
export function plateScale(values: Values, home: Place): string {
  const [w, h] = [values[3] / home[2], values[4] / home[3]];
  return w === 1 && h === 1 ? '' : `scale(${part(w)}, ${part(h)})`;
}

const TRANSFORMS: Record<Kind, (values: Values, home: Place, eye: Eye) => string> = {
  sign: ([, x, y, w, h, depth], home, eye) => {
    const scale = Math.exp(depth);
    const away = Math.exp(depth * FLIGHT);
    const left = eye.x + (x + w / 2 - eye.x) * away - (w * scale) / 2;
    const top = eye.y + (y + h / 2 - eye.y) * away - (h * scale) / 2;
    const size = scale === 1 ? '' : ` scale(${part(scale)})`;
    return `translate(${px(left - home[0])}, ${px(top - home[1])})${size}`;
  },
  name: ([, x, y, scale], home) =>
    `translate(${px(x - home[0])}, ${px(y - home[1])}) scale(${part(scale)})`,
  part: ([, x, y], home) => `translate(${px(x - home[0])}, ${px(y - home[1])})`,
  line: ([, ax, ay, bx, by], [cx, cy, dx, dy]) => {
    // Turned, stretched and moved so that both ends fit: a division of complex numbers.
    const [ux, uy, vx, vy] = [dx - cx, dy - cy, bx - ax, by - ay];
    const size = ux * ux + uy * uy || 1;
    const [a, b] = [(vx * ux + vy * uy) / size, (vy * ux - vx * uy) / size];
    const [e, f] = [ax - a * cx + b * cy, ay - b * cx - a * cy];
    return `matrix(${part(a)}, ${part(b)}, ${part(-b)}, ${part(a)}, ${part(e)}, ${part(f)})`;
  },
  fade: () => '',
};

type Drawn = HTMLElement | SVGElement;

export function draw(element: Drawn, kind: Kind, values: Values, home: Place, eye: Eye): void {
  const { style } = element;
  const isSeen = values[0] > 0.004;
  // `inherit`: a part never shows on a sign that does not.
  style.visibility = isSeen ? (kind === 'sign' ? 'visible' : 'inherit') : 'hidden';
  if (!isSeen) return;
  style.opacity = `${part(values[0])}`;
  style.transform = TRANSFORMS[kind](values, home, eye);
  if (kind === 'sign') {
    (element.firstElementChild as HTMLElement).style.transform = plateScale(values, home);
  }
}

/** Its own layer while it moves. A line has none: all of them are one picture. */
export function lift(element: Drawn, kind: Kind): void {
  if (kind !== 'line') element.style.willChange = 'transform, opacity';
}

export function settle(element: Drawn, kind: Kind): void {
  const { style } = element;
  style.visibility = style.opacity = style.transform = style.willChange = '';
  if (kind === 'sign') (element.firstElementChild as HTMLElement).style.transform = '';
}
