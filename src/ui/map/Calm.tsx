import { AUTO } from '../../map-days';
import { nameOf, nextOf } from './span';
import { useMapView } from './view';

interface Props {
  span: string;
  /** The way out: the next longer time that shows something, if that is known. */
  wider?: string;
  /** On the plane it comes and goes with the picture. */
  isHere?: boolean;
}

/** Nothing in the time the map looks at. */
export function Calm({ span, wider = nextOf(span, -1) ?? 'all', isHere = true }: Props) {
  const { time, thing } = useMapView();
  return (
    <div className="t-none mp-calm" data-t="calm" hidden={!isHere}>
      <p>
        {/* It holds older ones too: without any there is no running stash at all. */}
        {span === AUTO
          ? `No ${thing} is running`
          : `No running ${thing} changed in the last ${nameOf(span).replace(/^1 /, '')}`}
      </p>
      <button
        type="button"
        className="t-btn"
        // When it goes, the button in the row above that does the same takes the focus.
        data-focus="Longer time"
        onClick={() => time.set(wider)}
      >
        {wider === 'all' ? 'Show all' : `Show ${nameOf(wider)}`}
      </button>
    </div>
  );
}
