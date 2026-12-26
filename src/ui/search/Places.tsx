import { useMemo, type MouseEvent } from 'react';
import type { Stash } from '../../types';
import { Link } from '../app/Link';
import { to } from '../app/useRoute';
import { count } from '../shared/count';
import { Marked } from './Marked';
import { plain, reach } from './passage';
import { around, isSame, passageOf, type Place, type Spot } from './spots';

const FEW = 5;
/** A log of a million lines is one file too. */
const MOST = 200;

interface Props {
  id: string;
  /** Undefined until the stash is there; the places the search named are shown first. */
  stash: Stash | undefined;
  /** With its text when the search named it. */
  places: readonly (Place & { text?: string })[];
  words: string;
  spot: Spot;
  all: boolean;
  onAll: (all: boolean) => void;
  onClick: (event: MouseEvent, place: Spot) => void;
}

/** Under the chosen hit: file, line and text of its places. */
export function Places({ id, stash, places, words, spot, all, onAll, onClick }: Props) {
  const index = Math.max(
    0,
    places.findIndex((place) => isSame(place, spot)),
  );
  // Stepping within the shown ones moves the mark, not the rows.
  const from = all ? index - (index % MOST) : index - (index % FEW);
  const shown = useMemo(
    () => around(places, from + ((all ? MOST : FEW) >> 1), all ? MOST : FEW),
    [places, from, all],
  );
  const lines = useMemo(
    () =>
      shown.map((place, i) => ({
        place,
        text: stash
          ? passageOf(stash.files, place, words)
          : reach(plain(place.text ?? '', place.file), words),
        file: shown[i - 1]?.file === place.file ? '' : place.file,
      })),
    [shown, stash, words],
  );
  return (
    <div className="sr-places">
      {lines.map(({ place, text, file }) => (
        <Link
          key={`${place.file}:${place.line}`}
          data-key={`${id} ${place.file}:${place.line}`}
          to={to.stash(id, { file: place.file, line: place.line })}
          hit
          tabIndex={-1}
          className={isSame(place, spot) ? 'sr-place on' : 'sr-place'}
          aria-current={isSame(place, spot) || undefined}
          title={`${place.file}:${place.line}`}
          onClick={(event) => onClick(event, place)}
        >
          <span className="sr-file" dir="auto">
            {file}
          </span>
          <span className="sr-no">{place.line}</span>
          <span className="sr-text t-cut" dir="auto">
            <Marked text={text} words={words} />
          </span>
        </Link>
      ))}
      {places.length > FEW && (
        <button type="button" className="sr-all" onClick={() => onAll(!all)}>
          {all
            ? places.length > MOST
              ? `${MOST} of ${count(places.length)} · Fewer`
              : 'Fewer'
            : `All ${count(places.length)}`}
        </button>
      )}
    </div>
  );
}
