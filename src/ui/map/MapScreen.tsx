import { useEffect, useMemo, useRef } from 'react';
import { api } from '../../api';
import type { StartRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { useLoad } from '../app/useLoad';
import { useSize } from '../shared/useSize';
import { Bar } from './Bar';
import { BAR, frameOf, LEAST_WIDTH } from './layout';
import { mapData, OVERVIEW } from './model';
import { NoPart } from '../shared/NoPart';
import { part } from '../shared/part';
import { useMeasure } from './useMeasure';
import './map.css';
import './sign.css';
import './list.css';

/** The phone needs no plane and a large window no list. */
const plane = part(() => import('./Plane'));
const list = part(() => import('./List'));
const empty = part(() => import('./Empty'));
// Beside the overview, not after it; `frameOf` decides which one is used.
(window.innerWidth < LEAST_WIDTH ? list : plane).soon();

/** While the server builds the map: 2, 4, then every 8 seconds. */
const FIRST_WAIT_MS = 2000;
const LAST_WAIT_MS = 8000;

function useOverview() {
  const { data, error, reload } = useLoad(OVERVIEW, () => api.getOverview());
  const tries = useRef(0);
  const waiting = data?.ready === false;
  useEffect(() => {
    if (!waiting) {
      tries.current = 0;
      return;
    }
    const wait = Math.min(LAST_WAIT_MS, FIRST_WAIT_MS * 2 ** tries.current++);
    const timer = setTimeout(reload, wait);
    return () => clearTimeout(timer);
  }, [waiting, data, error, reload]);

  // Asked again whenever the window gets the focus; the same answer draws nothing anew.
  const content = data && JSON.stringify({ ...data, as_of: '', tags: [] });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `content` stands for `data`
  const map = useMemo(() => data && mapData(data), [content]);
  return { overview: data, map, error, reload };
}

/** The start screen: the main stashes and how they stand, what changed, what belongs together. */
export function MapScreen(_: { route: StartRoute }) {
  const { overview, map, error, reload } = useOverview();
  const [ref, size] = useSize<HTMLDivElement>();
  const measure = useMeasure();
  const { width = 0, height = 0 } = size ?? {};
  const frame = useMemo(() => frameOf(width, height - BAR), [width, height]);

  const { total = 0, ended = 0, ready, mains = [] } = overview ?? {};
  const none = !!overview && (total === 0 || (!!ready && mains.length === 0 && ended === total));
  const flat = !!size && !none && (!frame || ready === false);
  const forNone = empty.useLoaded(none);
  const forFlat = list.useLoaded(flat);
  const forPlane = plane.useLoaded(!!size && !none && !flat);
  const Empty = forNone.it?.Empty;
  const List = forFlat.it?.List;
  const Plane = forPlane.it?.Plane;
  const again = forNone.again ?? forFlat.again ?? forPlane.again;

  let content = null;
  if (overview && map) {
    const rows = List && <List overview={overview} data={map} />;
    const other = Empty ? (
      <Empty overview={overview} />
    ) : (
      (rows ?? (again && <NoPart again={again} />))
    );
    if (Plane && frame && measure) {
      content = <Plane overview={overview} data={map} frame={frame} measure={measure} />;
    } else if (other) {
      content = (
        <>
          <Bar overview={overview} />
          {other}
        </>
      );
    }
  } else if (error) {
    content = (
      <>
        <Bar />
        <div className="t-none">
          <p>{error.message}</p>
          <button type="button" className="t-btn" onClick={reload}>
            Try again
          </button>
        </div>
      </>
    );
  }
  return (
    <Screen title="Map" ready={!!content}>
      <div ref={ref} className="mp-root" aria-busy={!content}>
        {content}
      </div>
    </Screen>
  );
}
