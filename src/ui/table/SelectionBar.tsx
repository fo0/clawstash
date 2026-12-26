import type { StashRow } from '../../types';
import { count } from '../shared/count';
import { Icon } from '../shared/icons';
import { Menu } from '../shared/Menu';
import { Sure } from '../shared/Sure';
import { TagItems } from './TagItems';

interface Props {
  rows: readonly StashRow[];
  /** What runs now, instead of the buttons. */
  progress: string;
  onTag: (tag: string) => void;
  onArchive: (on: boolean) => void;
  onRemove: () => void;
  onEnd: () => void;
}

/** In the place of the filter while rows are selected. */
export function SelectionBar({ rows, progress, onTag, onArchive, onRemove, onEnd }: Props) {
  if (progress) {
    return (
      <b className="tb-count" role="status">
        {progress}
      </b>
    );
  }
  const back = rows.every(({ archived }) => archived);
  return (
    <div className="tb-bar" role="toolbar" aria-label="Selection">
      <b className="tb-count" aria-live="polite">
        {count(rows.length)} selected
      </b>
      <Menu
        label="Tag"
        worded
        className="tb-menu"
        button={(props) => (
          <button {...props} className="t-btn ghost">
            Tag
            <Icon name="down" size={13} />
          </button>
        )}
      >
        <TagItems create onPick={onTag} />
      </Menu>
      <button type="button" className="t-btn ghost" onClick={() => onArchive(!back)}>
        {back ? 'Unarchive' : 'Archive'}
      </button>
      <Sure onSure={onRemove} className="t-btn ghost">
        Delete
      </Sure>
      <button
        type="button"
        className="t-ib"
        aria-label="End selection"
        title="End selection"
        onClick={onEnd}
      >
        <Icon name="x" />
      </button>
    </div>
  );
}
