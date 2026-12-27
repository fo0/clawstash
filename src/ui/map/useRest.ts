import { useState } from 'react';

/** A hand on the wheel moves the mouse a little. */
const SLIP = 8;

type Point = Pick<PointerEvent, 'clientX' | 'clientY'>;

/**
 * Whether the pointer rests since the map began to move. The picture has moved
 * under it then, not it: it points at nothing until it moves by itself.
 */
export interface Rest {
  /** Where the pointer is. The wheel knows it too, before the first move. */
  see: (event: Point) => void;
  begin: () => void;
  end: () => void;
  /** Asked with each event of the pointer; the first one further away ends the rest. */
  holds: (event: Point) => boolean;
  /** The same without looking at an event. */
  isOn: () => boolean;
}

function restOf(): Rest {
  let at: Point = { clientX: 0, clientY: 0 };
  let from: Point | null = null;
  let isMoving = false;
  return {
    see: ({ clientX, clientY }) => void (at = { clientX, clientY }),
    begin: () => {
      isMoving = true;
      from = at;
    },
    end: () => {
      // The way counts from where the pointer is when the picture stands again.
      if (isMoving) from = at;
      isMoving = false;
    },
    holds: ({ clientX, clientY }) => {
      if (isMoving || !from) return isMoving;
      if (Math.hypot(clientX - from.clientX, clientY - from.clientY) > SLIP) from = null;
      return from !== null;
    },
    isOn: () => from !== null,
  };
}

export const useRest = (): Rest => useState(restOf)[0];
