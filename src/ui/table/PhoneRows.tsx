import { memo, useCallback, useEffect, useRef } from 'react';
import { Link } from '../app/Link';
import { Icon } from '../shared/icons';
import { ago } from '../shared/when';
import { isQuiet, Marks, pageOf, Says, type RowProps } from './parts';
import { RowMenu } from './RowMenu';
import type { ListProps } from './TableScreen';
import { useWalk } from './useWalk';

/** The next page is asked for this far before the end, in heights of the list. */
const AHEAD = 4;

const PhoneRow = memo(function PhoneRow(props: RowProps & { on: ListProps['on'] }) {
  const { row, tab, favorite, unsaved, now, on } = props;
  return (
    <li className={row.change ? 'tb-item new' : 'tb-item'} data-row={row.id}>
      <Link to={pageOf(row)} data-key={row.id} data-cell="name" tabIndex={tab ? 0 : -1}>
        <span className="tb-item-top">
          <b dir="auto">{row.sign}</b>
          <Marks row={row} unsaved={unsaved} />
          {favorite && <Icon name="star-on" size={12} />}
        </span>
        <span className={isQuiet(row) ? 'tb-item-says tb-quiet' : 'tb-item-says'} dir="auto">
          <Says row={row} />
        </span>
      </Link>
      <span className="tb-item-ago">{ago(row.changed_at, now)}</span>
      <RowMenu
        row={row}
        onCopyLink={on.copyLink}
        onArchive={on.archive}
        onRemove={on.remove}
        phone={{ favorite, onStar: on.star }}
      />
    </li>
  );
});

/** The table below 700 px: a name and two lines each. */
export function PhoneRows({ list, favorites, unsaved, now, on, stay }: ListProps) {
  const { data, want } = list;
  const rows = data?.rows ?? [];
  const box = useRef<HTMLUListElement>(null);
  const loaded = rows.length;
  const more = useCallback(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop < el.clientHeight * (AHEAD + 1)) want(loaded + 1);
  }, [want, loaded]);
  useEffect(more, [more]);
  const walk = useWalk({ box, rows, total: data?.total ?? 0, want, page: 8 });
  useEffect(() => {
    const { at, move } = walk;
    stay.current = () => () => move(at);
  });
  return (
    <ul
      ref={box}
      className="tb-list t-scroll"
      data-scroll="table"
      aria-label="Stashes"
      aria-busy={!list.settled}
      onScroll={more}
      onKeyDown={walk.onKeyDown}
      onFocus={walk.onFocus}
      onBlur={walk.onBlur}
    >
      {rows.map((row, at) => (
        <PhoneRow
          key={row.id}
          row={row}
          tab={at === walk.at}
          favorite={favorites.has(row.id)}
          unsaved={unsaved.has(row.id)}
          now={now}
          on={on}
        />
      ))}
    </ul>
  );
}
