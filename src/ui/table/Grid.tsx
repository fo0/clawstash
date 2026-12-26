import { Fragment, useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Icon } from '../shared/icons';
import type { Sort } from './order';
import { Row } from './Row';
import type { ListProps } from './TableScreen';
import { useWalk } from './useWalk';
import { useWindow } from './useWindow';

/** Above the rows; in grid.css too. */
const HEAD = 32;
const ROW = 28;
/** For a finger. */
const TALL_ROW = 44;
/** Loaded before they are reached. */
const AHEAD = 100;

const HEADS: { sort: Sort; label: string; className: string }[] = [
  { sort: 'changed', label: 'Updated', className: 'tb-n' },
  { sort: 'created', label: 'Created', className: 'tb-n tb-created' },
  { sort: 'size', label: 'Size', className: 'tb-n tb-size' },
  { sort: 'reads', label: 'Read', className: 'tb-n tb-reads' },
];

/** The table from 700 px on: only the rows in view are drawn, the heads stay. */
export function Grid(props: ListProps) {
  const { list, order, onSort, picked, onPick, onPickAll, picksAll, favorites, unsaved } = props;
  const { now, on, stay } = props;
  const { key, data, want } = list;
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const [height] = useState(() =>
    typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? TALL_ROW : ROW,
  );
  const view = useWindow(key, rows, total, height);
  const { box, top, visible, from, to } = view;
  const show = useCallback(
    (at: number) => {
      const el = box.current;
      if (!el) return;
      const y = at * height;
      const room = el.clientHeight - HEAD;
      if (y < el.scrollTop) el.scrollTop = y;
      else if (y + height > el.scrollTop + room) el.scrollTop = y + height - room;
    },
    [box, height],
  );
  const walk = useWalk({
    box,
    rows,
    total,
    want,
    page: Math.max(1, visible - 3),
    inView: { from: top, to: top + visible },
    show,
    onSpace: onPick,
  });
  useEffect(() => want(to + AHEAD), [want, to, key]);
  useEffect(() => {
    const { at, move } = walk;
    stay.current = () => () => move(at);
  });

  const drawn = Array.from(
    { length: Math.max(0, Math.min(to, rows.length) - from) },
    (_, at) => from + at,
  );
  // The row with the focus stays, however far the wheel went.
  if (walk.focused && rows[walk.at]) {
    if (walk.at < from) drawn.unshift(walk.at);
    if (walk.at >= to) drawn.push(walk.at);
  }
  const gap = (from: number, to: number) =>
    to > from && (
      <tr className="tb-gap" aria-hidden="true">
        {/* No colSpan: it would bring back the columns a narrow table leaves out. */}
        <td style={{ height: (to - from) * height }} />
      </tr>
    );
  const head = ({ sort, label, className }: (typeof HEADS)[number]) => {
    const is = order.sort === sort;
    return (
      <th
        key={sort}
        scope="col"
        className={is ? `${className} on` : className}
        aria-sort={is ? (order.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      >
        <button type="button" onClick={() => onSort(sort)}>
          {label}
          {is && <Icon name={order.dir === 'asc' ? 'up' : 'down'} size={13} />}
        </button>
      </th>
    );
  };
  const some = picked.size > 0;
  return (
    <div
      ref={view.ref}
      className="tb-box t-scroll"
      data-scroll="table"
      style={{ '--tb-row': `${height}px` } as CSSProperties}
      onScroll={view.onScroll}
    >
      <table
        role="grid"
        aria-label="Stashes"
        aria-rowcount={total + 1}
        aria-multiselectable="true"
        aria-busy={!list.settled}
      >
        <thead>
          <tr aria-rowindex={1}>
            <th className="tb-pick">
              <button
                type="button"
                role="checkbox"
                aria-checked={picksAll ? true : some ? 'mixed' : false}
                aria-label="Select all"
                title="Select all"
                onClick={onPickAll}
              >
                <span className={picksAll ? 't-check on' : 't-check'}>
                  <Icon name="check" size={11} />
                </span>
              </button>
            </th>
            {head({ sort: 'name', label: 'Name', className: 'tb-name' })}
            <th scope="col" className="tb-says">
              How it stands
            </th>
            {HEADS.map(head)}
            <th scope="col" className="tb-belongs">
              Belongs to
            </th>
            <th scope="col" className="tb-tags">
              Tags
            </th>
            <th className="tb-acts">
              <span className="t-hide">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody onKeyDown={walk.onKeyDown} onFocus={walk.onFocus} onBlur={walk.onBlur}>
          {drawn.map((at, n) => {
            const row = rows[at]!;
            return (
              <Fragment key={row.id}>
                {gap(n ? drawn[n - 1]! + 1 : 0, at)}
                <Row
                  row={row}
                  index={at + 2}
                  tab={at === walk.at}
                  picked={picked.has(row.id)}
                  favorite={favorites.has(row.id)}
                  unsaved={unsaved.has(row.id)}
                  now={now}
                  onPick={onPick}
                  on={on}
                />
              </Fragment>
            );
          })}
          {gap(drawn.length ? drawn.at(-1)! + 1 : 0, total)}
        </tbody>
      </table>
    </div>
  );
}
