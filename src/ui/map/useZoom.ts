import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import type { Frame } from './layout';
import { levelOf, SPANS } from './span';
import { usePinch } from './usePinch';
import type { Rest } from './useRest';
import { useWheel } from './useWheel';
import { useMapView } from './view';
import { Engine } from './zoom/engine';
import type { Elements } from './zoom/movers';
import type { Score } from './zoom/score';

const isStill = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Everything the engine moves says so with `data-t`, on the plane and in the row above it. */
function elementsIn(root: Element | null | undefined): Elements {
  const found: Elements = new Map();
  for (const it of root?.querySelectorAll<HTMLElement | SVGElement>('[data-t]') ?? []) {
    found.set(it.dataset.t!, it);
  }
  return found;
}

interface Options {
  plane: RefObject<HTMLElement | null>;
  frame: Frame;
  score: Score;
  /** What React draws, and what the reader asked for. */
  level: number;
  span: string;
  rest: Rest;
  onStart: () => void;
  onRest: (level: number) => void;
}

/** The engine for a plane: the wheel, two fingers and the setting move it, React draws where it rests. */
export function useZoom({ plane, frame, score, level, span, rest, onStart, onRest }: Options) {
  const latest = useRef({ onStart, onRest });
  useLayoutEffect(() => {
    latest.current = { onStart, onRest };
  });
  const { time } = useMapView();
  const engine = useMemo(
    () =>
      new Engine({
        // What only fits a picture at rest is hidden with this (`sign.css`).
        onStart: () => {
          if (plane.current) plane.current.dataset.moving = '';
          rest.begin();
          latest.current.onStart();
        },
        onRest: (level) => {
          delete plane.current?.dataset.moving;
          rest.end();
          latest.current.onRest(level);
        },
        onChosen: (level) => time.set(SPANS[level]!),
        isStill,
      }),
    [plane, rest, time],
  );
  // Before the browser paints what React has drawn.
  useLayoutEffect(() => {
    engine.seatAt(score, level, elementsIn(plane.current?.parentElement));
  }, [engine, plane, score, level]);
  const { width, plane: height } = frame;
  useLayoutEffect(() => {
    engine.goTo(levelOf(span), { x: width / 2, y: height / 2 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- another window is no other time
  }, [engine, span]);
  useLayoutEffect(() => () => engine.stop(), [engine]);

  const turn = (turns: number, { clientX, clientY }: Pick<Touch, 'clientX' | 'clientY'>) => {
    rest.see({ clientX, clientY });
    // Read once for each push: around another point in the middle of it the picture would jump.
    const box = engine.isMoving ? undefined : plane.current?.getBoundingClientRect();
    engine.turn(turns, { x: clientX - (box?.left ?? 0), y: clientY - (box?.top ?? 0) });
  };
  useWheel(plane, turn);
  usePinch(plane, {
    onTurn: turn,
    onHold: () => engine.hold(),
    onLetGo: () => engine.letGo(),
  });
}
