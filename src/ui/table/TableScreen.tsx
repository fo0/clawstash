import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { StashRow } from '../../types';
import { Link } from '../app/Link';
import { replace } from '../app/nav';
import { to, type StartRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { useApp } from '../app/store';
import { useLayer } from '../app/layers';
import { useHere } from '../app/useRoute';
import { Drop } from '../shared/Drop';
import { Seg } from '../shared/Seg';
import { useMinute } from '../shared/when';
import { Filter, type Choice } from './Filter';
import { wordOf } from './queries';
import { Grid } from './Grid';
import { keepOrder, orderOf, turned, type Order, type Sort } from './order';
import { unsavedIds } from './parts';
import { PhoneRows } from './PhoneRows';
import { SelectionBar } from './SelectionBar';
import { SortMenu } from './SortMenu';
import { useActions } from './useActions';
import { useRows, type RowList } from './useRows';
import './table.css';
import './grid.css';

/** What the table and the rows of the phone are given. */
export interface ListProps {
  list: RowList;
  order: Order;
  onSort: (sort: Sort) => void;
  picked: ReadonlyMap<string, StashRow>;
  onPick: (row: StashRow) => void;
  onPickAll: () => void;
  picksAll: boolean;
  favorites: ReadonlySet<string>;
  unsaved: ReadonlySet<string>;
  now: number;
  /** Stays the same object, so rows are drawn only when they change. */
  on: Record<'star' | 'copyLink' | 'archive' | 'remove', (row: StashRow) => void>;
  /** Notes the row of the keyboard; what it returns puts the focus back there. */
  stay: RefObject<() => () => void>;
}

const NOTHING: ReadonlyMap<string, StashRow> = new Map();

/** All stashes, one row each: the second view of the start screen. */
export function TableScreen({ route }: { route: StartRoute }) {
  const { width, favorites } = useApp();
  const { how, visit } = useHere();
  const now = useMinute();
  const [unsaved] = useState(unsavedIds);
  const order = orderOf(route);
  const list = useRows(route, order, favorites);
  const { data, error, settled, want } = list;
  const { actions, progress } = useActions(route, list);
  const phone = width === 'phone';
  /** The rows here are those of another filter, and the right ones do not come. */
  const lost = !!error && list.total === undefined;
  const word = wordOf(route);

  const frame = useRef<HTMLDivElement>(null);
  const stay = useRef<() => () => void>(() => () => {});
  const toTop = () => frame.current?.querySelector('[data-scroll]')?.scrollTo?.(0, 0);

  const [picked, setPicked] = useState(NOTHING);
  const [wantsAll, setWantsAll] = useState(false);
  const unpick = useCallback(() => {
    setPicked(NOTHING);
    setWantsAll(false);
  }, []);
  const pick = useCallback((row: StashRow) => {
    setPicked((old) => {
      const next = new Map(old);
      if (!next.delete(row.id)) next.set(row.id, row);
      return next;
    });
  }, []);
  const picksAll =
    !!data?.total && settled && !data.next && data.rows.every(({ id }) => picked.has(id));
  const pickAll = () => {
    if (picksAll || wantsAll) return unpick();
    setWantsAll(true);
    want(Infinity);
  };
  // All means all, so the rest has to come first.
  useEffect(() => {
    if (!wantsAll || !data || !settled) return;
    if (error) setWantsAll(false);
    if (error || data.next) return;
    setWantsAll(false);
    setPicked(new Map(data.rows.map((row) => [row.id, row])));
  }, [wantsAll, data, settled, error]);
  const drop = useCallback((isGone: (id: string) => boolean) => {
    setPicked((old) => {
      const left = [...old].filter(([id]) => !isGone(id));
      return left.length === old.size ? old : new Map(left);
    });
  }, []);
  // Somebody else deleted it, or it left the filter: nobody sees that it is selected.
  useEffect(() => {
    if (!data || !settled || data.next || data.rows.length !== data.total) return;
    const here = new Set(data.rows.map(({ id }) => id));
    drop((id) => !here.has(id));
  }, [data, settled, drop]);
  useLayer(picked.size > 0, unpick);

  // Another filter by a link of the bar, not by the menu here.
  const filter = `${route.only}/${route.tag}`;
  const [shown, setShown] = useState(filter);
  if (shown !== filter) {
    setShown(filter);
    unpick();
  }
  useEffect(() => {
    if (how === 'go') toTop();
  }, [how, visit]);

  const choose = (choice: Choice) => {
    replace({ ...route, ...choice });
    toTop();
  };
  const sortBy = (sort: Sort) => {
    const next = turned(order, sort);
    keepOrder(next);
    replace({ ...route, ...next });
    toTop();
  };

  const on = useMemo<ListProps['on']>(() => {
    const keeping = (run: (row: StashRow) => Promise<string[]>) => (row: StashRow) => {
      const back = stay.current();
      void run(row).then((done) => {
        drop((id) => done.includes(id));
        if (done.length) back();
      });
    };
    return {
      star: actions.star,
      copyLink: actions.copyLink,
      archive: keeping((row) => actions.archive([row], !row.archived)),
      remove: keeping((row) => actions.remove([row])),
    };
  }, [actions, drop]);
  /** What failed stays selected. */
  const onPicked = (run: (rows: StashRow[]) => Promise<string[]>) => {
    const back = stay.current();
    void run([...picked.values()]).then((done) => {
      const ok = new Set(done);
      drop((id) => ok.has(id));
      if (done.length) back();
    });
  };

  const props: ListProps = {
    ...{ list, order, onSort: sortBy, picked, onPick: pick, onPickAll: pickAll, picksAll },
    ...{ favorites, unsaved, now, on, stay },
  };
  return (
    <Screen title={word || 'All stashes'} ready={settled || !!error} className="tb-screen">
      <div className="tb-head">
        {picked.size > 0 || progress ? (
          <SelectionBar
            rows={[...picked.values()]}
            progress={progress}
            onTag={(tag) => onPicked((rows) => actions.tag(rows, tag))}
            onArchive={(archived) => onPicked((rows) => actions.archive(rows, archived))}
            onRemove={() => onPicked(actions.remove)}
            onEnd={unpick}
          />
        ) : (
          <Filter route={route} total={list.total} since={data?.since ?? ''} onChoose={choose} />
        )}
        <span className="t-end" />
        {phone && <SortMenu order={order} onSort={sortBy} />}
        <Seg
          small
          label="View"
          value="table"
          options={[
            { value: 'map', label: 'Map' },
            { value: 'table', label: 'Table' },
          ]}
          onChange={(view) => {
            // The filter waits in the address while the map is shown.
            if (view !== 'table') replace({ ...route, view });
          }}
        />
      </div>
      <div ref={frame} className="tb-main">
        {data &&
          data.total > 0 &&
          !lost &&
          (phone ? <PhoneRows {...props} /> : <Grid {...props} />)}
        {data && data.total === 0 && settled && (
          <div className="t-none">
            {word ? 'Nothing here' : 'No stashes yet'}
            {word ? (
              <button type="button" className="t-btn" onClick={() => choose({ only: '', tag: '' })}>
                Show all
              </button>
            ) : (
              <Link to={to.fresh()} className="t-btn main">
                New stash
              </Link>
            )}
          </div>
        )}
        {error && (
          <div className={data && !lost ? 'tb-error' : 't-none'} role="alert">
            <span>{error.message}</span>
            <button type="button" className="t-btn" onClick={list.reload}>
              Try again
            </button>
          </div>
        )}
        <Drop className="tb-drop" within={frame} />
      </div>
    </Screen>
  );
}
