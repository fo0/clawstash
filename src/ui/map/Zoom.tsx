import { AUTO } from '../../map-days';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import { NAMED, nameOf, nextOf, zoom, type Way } from './span';
import { useMapView } from './view';

/** How long a time the map looks at. At an end the button stays, so the focus does too. */
export function Zoom() {
  const { time } = useMapView();
  const span = time.use();
  const step = (way: Way, label: string, keys: string) => (
    <button
      type="button"
      className="t-ib"
      aria-label={label}
      title={`${label} (${keys})`}
      aria-disabled={!nextOf(span, way)}
      data-focus={label}
      onClick={() => zoom(time, way)}
    >
      <Icon name={way > 0 ? 'plus' : 'minus'} size={14} />
    </button>
  );
  return (
    <div className="mp-zoom" role="group" aria-label="Time on the map">
      {step(-1, 'Longer time', '- or wheel down')}
      <Menu
        label="Changed within"
        worded
        button={(props) => (
          <button
            {...props}
            className="mp-span"
            aria-label={`Changed within: ${nameOf(span)}`}
            title="Changed within"
            data-focus="Changed within"
            // The time runs here while the map moves (`zoom/engine.ts`).
            data-t="time"
          >
            {nameOf(span)}
          </button>
        )}
      >
        {NAMED.map((it) => (
          <MenuItem
            key={it}
            on={it === span}
            hint={it === AUTO ? 'Recent first, filled up with older' : undefined}
            onSelect={() => time.set(it)}
          >
            {nameOf(it)}
          </MenuItem>
        ))}
      </Menu>
      {step(1, 'Shorter time', '+ or wheel up')}
    </div>
  );
}
