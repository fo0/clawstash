import { memo, type MouseEvent } from 'react';
import type { StashRow } from '../../types';
import { formatBytes } from '../../utils/format';
import { isModifiedClick } from '../../utils/link-click';
import { Link } from '../app/Link';
import { go } from '../app/nav';
import { to } from '../app/route';
import { Icon } from '../shared/icons';
import { count } from '../shared/count';
import { ago, day, full } from '../shared/when';
import { isQuiet, Marks, nameTip, pageOf, Says, saysTip, type RowProps } from './parts';
import { RowMenu } from './RowMenu';
import type { ListProps } from './TableScreen';

interface Props extends RowProps {
  /** 1 is the head. */
  index: number;
  picked: boolean;
  onPick: (row: StashRow) => void;
  on: ListProps['on'];
}

/** "3 Dec", in another year "Dec 2025": the column is narrow, the tooltip has it all. */
const shortDay = (iso: string, now: number) => day(iso, now).replace(/^\d+ (?=\w+ \d{4}$)/, '');

export const Row = memo(function Row(props: Props) {
  const { row, tab, favorite, unsaved, now, index, picked, onPick, on } = props;
  const { id, name, sign, belongs, change, tags, reads } = row;
  const star = favorite ? 'Remove from favorites' : 'Add to favorites';
  // Name and sentence are links; a click between the numbers does the same.
  const open = (event: MouseEvent) => {
    if ((event.target as Element).closest('a, button, [role="menu"]')) return;
    if (!isModifiedClick(event) && !getSelection()?.toString()) go(pageOf(row));
  };
  return (
    <tr
      className={`tb-row ${change ? 'new' : ''} ${picked ? 'on' : ''}`}
      data-row={id}
      aria-rowindex={index}
      aria-selected={picked}
      onClick={open}
    >
      <td className="tb-pick">
        <button
          type="button"
          role="checkbox"
          aria-checked={picked}
          aria-label={`Select ${name}`}
          title="Select"
          tabIndex={-1}
          onClick={() => onPick(row)}
        >
          <span className={picked ? 't-check on' : 't-check'}>
            <Icon name="check" size={11} />
          </span>
        </button>
      </td>
      <td className="tb-name">
        <Link
          to={pageOf(row)}
          data-key={id}
          data-cell="name"
          tabIndex={tab ? 0 : -1}
          title={nameTip(row)}
        >
          <b className="t-cut" dir="auto">
            {sign}
          </b>
          <Marks row={row} unsaved={unsaved} />
        </Link>
      </td>
      <td className="tb-says">
        <Link
          to={pageOf(row)}
          data-key={`${id} says`}
          tabIndex={-1}
          title={saysTip(row)}
          className={isQuiet(row) ? 't-cut tb-quiet' : 't-cut'}
          dir="auto"
        >
          <Says row={row} />
        </Link>
      </td>
      <td className="tb-n" title={full(row.changed_at)}>
        {ago(row.changed_at, now)}
      </td>
      <td className="tb-n tb-created" title={full(row.created_at)}>
        {shortDay(row.created_at, now)}
      </td>
      <td className="tb-n tb-size">{formatBytes(row.total_size)}</td>
      <td className="tb-n tb-reads">{count(reads)}</td>
      <td className="tb-belongs">
        {belongs && (
          <Link
            to={to.stash(belongs.id)}
            data-key={`${id} belongs`}
            data-cell="belongs"
            tabIndex={-1}
            title={`${belongs.sign}\n${belongs.why}`}
            className="t-cut"
            dir="auto"
          >
            {belongs.sign}
            <bdi className="tb-why">{belongs.why}</bdi>
          </Link>
        )}
      </td>
      <td className="tb-tags">
        <div className="t-cut" dir="auto" title={tags.join(', ')}>
          {tags.join(', ')}
        </div>
      </td>
      <td className="tb-acts">
        <div>
          <RowMenu row={row} onCopyLink={on.copyLink} onArchive={on.archive} onRemove={on.remove} />
          <button
            type="button"
            className={favorite ? 't-ib tb-star on' : 't-ib tb-star'}
            aria-pressed={favorite}
            aria-label={star}
            title={star}
            tabIndex={-1}
            data-cell="star"
            onClick={() => on.star(row)}
          >
            <Icon name={favorite ? 'star-on' : 'star'} size={15} />
          </button>
        </div>
      </td>
    </tr>
  );
});
