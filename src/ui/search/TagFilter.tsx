import { Icon } from '../shared/icons';
import { change } from './address';

/** The tag the hits are cut down to, in the list and on the map. A click takes it away. */
export function TagFilter({ tag }: { tag: string }) {
  return (
    <button
      type="button"
      className="t-btn on sr-tag"
      title="Remove the tag filter"
      aria-label={`Remove the tag filter ${tag}`}
      onClick={() => change({ tag: '' })}
    >
      <span className="t-cut">{tag}</span> <Icon name="x" size={13} />
    </button>
  );
}
