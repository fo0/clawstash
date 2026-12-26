import { useEffect, useRef, type MouseEvent } from 'react';
import type { SearchHit, Stash } from '../../types';
import { count } from '../shared/count';
import { HitRow, hitKey } from './HitRow';
import { Places } from './Places';
import type { Place, Spot } from './spots';

/** The next page is asked for well before the end is in view. */
const AHEAD = '300px';

interface Props {
  stashes: readonly SearchHit[];
  words: string;
  /** Key of the chosen row. */
  at: string;
  /** False on the phone until arrows are used: a tap opens, nothing is chosen. */
  marks: boolean;
  /** The chosen hit and where in it one is. Undefined: no places are shown. */
  chosen: { stash: Stash | undefined; places: readonly Place[]; spot: Spot } | undefined;
  counts: ReadonlyMap<string, number>;
  all: boolean;
  onAll: (all: boolean) => void;
  onClick: (event: MouseEvent, key: string) => void;
  onPlace: (event: MouseEvent, place: Spot) => void;
  /** Undefined when all are here. */
  more: (() => void) | undefined;
}

/** The hits in the order of the server; ended and archived ones behind the others. */
export function HitList(props: Props) {
  const { stashes, words, at, marks, chosen, counts, all, onAll, onClick, onPlace, more } = props;
  const ended = stashes.filter(isOver);
  const row = (hit: SearchHit) => {
    const on = hitKey(hit.id) === at;
    return (
      <div key={hit.id} className="sr-item">
        <HitRow
          hit={hit}
          words={words}
          spot={on ? chosen?.spot : undefined}
          count={counts.get(hit.id)}
          on={on && marks}
          stop={on}
          onClick={onClick}
        />
        {on && chosen && chosen.places.length > 0 && (
          <Places {...{ ...chosen, id: hit.id, words, all, onAll }} onClick={onPlace} />
        )}
      </div>
    );
  };
  return (
    <>
      {stashes.filter((hit) => !isOver(hit)).map(row)}
      {more && <More key={stashes.length} onReach={more} />}
      {ended.length > 0 && (
        <>
          <h2 className="sr-group">
            Ended <small>{more ? '' : count(ended.length)}</small>
          </h2>
          {ended.map(row)}
        </>
      )}
    </>
  );
}

export const isOver = ({ ended, archived }: SearchHit): boolean => ended || archived;

function More({ onReach }: { onReach: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onReach();
      },
      { root: ref.current?.closest('[data-scroll]'), rootMargin: AHEAD },
    );
    if (ref.current) watch.observe(ref.current);
    return () => watch.disconnect();
  }, [onReach]);
  return <div ref={ref} className="sr-more" />;
}
