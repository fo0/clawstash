import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { api } from '../../api';
import type { Tie } from '../../knowledge-types';
import { useLayer } from '../app/layers';
import { useLoad } from '../app/useLoad';
import type { Rest } from './useRest';

/** Between two signs nothing is chosen for a moment: that must not flash. */
const LEAVE_MS = 140;
/** The names are small and lie close together: the pointer often only crosses them. */
const NAME_MS = 80;
/** Nor is each of them worth a request. */
const ASK_MS = 90;

interface Choice {
  id: string;
  by: 'pointer' | 'keys';
}

const idAt = (target: EventTarget | null) => {
  const element = target instanceof Element ? target.closest<HTMLElement>('[data-pick]') : null;
  return { id: element?.dataset.pick, isName: element?.dataset.name !== undefined };
};

/**
 * Which stash is looked at more closely: under the pointer, or with the focus of
 * the keyboard. A finger chooses nothing, its first tap opens the stash. Esc lets go,
 * and so does a zoom (`letGo`), else all but one sign would be pale on the way.
 */
export function useChoice(plane: RefObject<HTMLElement | null>, rest: Rest) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const choose = useCallback((next: Choice | null, wait = 0) => {
    clearTimeout(timer.current);
    const set = () =>
      setChoice((old) => (old?.id === next?.id && old?.by === next?.by ? old : next));
    if (wait) timer.current = setTimeout(set, wait);
    else set();
  }, []);
  const clear = useCallback(() => choose(null), [choose]);
  useLayer(choice !== null, clear);

  const letGo = (wait = 0) => {
    clearTimeout(timer.current);
    if (choice?.by === 'pointer') choose(null, wait);
  };
  const pointAt = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    const { id, isName } = idAt(event.target);
    if (id) choose({ id, by: 'pointer' }, isName ? NAME_MS : 0);
    else letGo(LEAVE_MS);
  };
  return {
    id: choice?.id,
    letGo,
    handlers: {
      onPointerOver: (event: PointerEvent) => {
        if (!rest.holds(event)) pointAt(event);
      },
      onPointerMove: (event: PointerEvent) => {
        rest.see(event);
        if (rest.isOn() && !rest.holds(event)) pointAt(event);
      },
      onPointerLeave: () => letGo(),
      onFocus: (event: FocusEvent) => {
        const { id } = idAt(event.target);
        if (id && event.target.matches(':focus-visible')) choose({ id, by: 'keys' });
      },
      onBlur: (event: FocusEvent) => {
        const to = event.relatedTarget;
        const inside = to instanceof Node && plane.current?.contains(to);
        if (choice?.by === 'keys' && !(inside && idAt(to).id)) choose(null);
      },
    },
  };
}

/** Everything that belongs to a stash, a moment after it was chosen. */
export function useRelated(id: string | undefined): readonly Tie[] | undefined {
  const [asked, setAsked] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => setAsked(id), ASK_MS);
    return () => clearTimeout(timer);
  }, [id]);
  const key = id && asked === id ? `stash/${id}/related` : null;
  return useLoad(key, () => api.getRelated(id!)).data?.related;
}
