import type { Stash } from '../../types';
import { count } from '../shared/count';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import { useSize } from '../shared/useSize';
import { isSame, type Place, type Spot } from './spots';
import { nextPlace } from './useReading';

/** Width of a letter in the type of a file name, and what stands around it. */
const LETTER = 7.9;
const AROUND = 24;

interface Props {
  stash: Stash;
  spot: Spot;
  places: readonly Place[];
  onSpot: (spot: Spot) => void;
}

/** The files, and the way from place to place. */
export function ReaderFiles({ stash: { files }, spot, places, onSpot }: Props) {
  const [ref, size] = useSize<HTMLDivElement>();
  const front = (files.find(({ filename }) => filename === spot.file) ?? files[0])?.filename ?? '';
  const need = files.reduce((sum, { filename }) => sum + filename.length * LETTER + AROUND, 0);
  const tight = !!size && files.length > 1 && need > size.width;
  const open = (name: string) =>
    onSpot(places.find(({ file }) => file === name) ?? { file: name, line: 0 });

  const at = places.findIndex((place) => isSame(place, spot));
  const step = (by: 1 | -1, label: string, icon: 'left' | 'right') => {
    const next = nextPlace(places, spot, by);
    return (
      <button
        type="button"
        className="t-ib"
        aria-label={label}
        title={label}
        aria-disabled={!next}
        onClick={() => next && onSpot(next)}
      >
        <Icon name={icon} size={16} />
      </button>
    );
  };

  return (
    <div className="sr-files">
      <div className="sr-chips" ref={ref}>
        {tight ? (
          <Menu
            label="Files"
            worded
            button={(props) => (
              <button {...props} className="sr-chip on" title={front}>
                <span className="t-cut" dir="auto">
                  {front}
                </span>
                <Icon name="down" size={14} />
              </button>
            )}
          >
            {files.map(({ filename }) => (
              <MenuItem
                key={filename}
                className="sr-file-item"
                on={filename === front}
                hint={places.filter(({ file }) => file === filename).length || undefined}
                title={filename}
                onSelect={() => open(filename)}
              >
                {filename}
              </MenuItem>
            ))}
          </Menu>
        ) : (
          files.map(({ filename }) => (
            <button
              key={filename}
              type="button"
              className={filename === front ? 'sr-chip on' : 'sr-chip'}
              aria-current={filename === front || undefined}
              title={filename}
              onClick={() => open(filename)}
            >
              <span className="t-cut" dir="auto">
                {filename}
              </span>
            </button>
          ))
        )}
      </div>
      {places.length > 0 && (
        <div className="sr-step">
          <span role="status">
            {at < 0 ? count(places.length) : `${count(at + 1)} of ${count(places.length)}`}
          </span>
          {step(-1, 'Previous place', 'left')}
          {step(1, 'Next place', 'right')}
        </div>
      )}
    </div>
  );
}
