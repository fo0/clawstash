import { useMemo } from 'react';
import type { StartRoute } from '../app/route';
import { Screen } from '../app/Screen';
import { useKeys } from '../app/useKeys';
import { NoPart } from '../shared/NoPart';
import { part } from '../shared/part';
import { useSize } from '../shared/useSize';
import { Bar } from './Bar';
import { BAR, frameOf, LEAST_WIDTH } from './layout';
import { Lost } from './Lost';
import { zoom } from './span';
import { useMeasure } from './useMeasure';
import { useOverview } from './useOverview';
import './map.css';
import './sign.css';
import './list.css';

/** The phone needs no plane and a large window no list. */
const plane = part(() => import('./Plane'));
const list = part(() => import('./List'));
const empty = part(() => import('./Empty'));
// Beside the overview, not after it; `frameOf` decides which one is used.
(window.innerWidth < LEAST_WIDTH ? list : plane).soon();

/** The start screen: the main stashes and how they stand, what changed, what belongs together. */
export function MapScreen(_: { route: StartRoute }) {
  const { byLevel, here, error, reload, span, isComing } = useOverview();
  const [ref, size] = useSize<HTMLDivElement>();
  const measure = useMeasure();
  const { width = 0, height = 0 } = size ?? {};
  const frame = useMemo(() => frameOf(width, height - BAR), [width, height]);

  const { overview, data } = here ?? {};
  const { total = 0, ended = 0, ready, mains = [], window: time } = overview ?? {};
  // All of it and `auto` hold every store that has a running stash.
  const isWhole = !time || time.older !== undefined;
  const none =
    !!overview && (total === 0 || (!!ready && isWhole && !mains.length && ended === total));
  const flat = !!size && !none && (!frame || ready === false);
  const forNone = empty.useLoaded(none);
  const forFlat = list.useLoaded(flat);
  const forPlane = plane.useLoaded(!!size && !none && !flat);
  const Empty = forNone.it?.Empty;
  const List = forFlat.it?.List;
  const Plane = forPlane.it?.Plane;
  const again = forNone.again ?? forFlat.again ?? forPlane.again;
  const zoomIn = () => zoom(1);
  useKeys({ '+': zoomIn, '=': zoomIn, '-': () => zoom(-1) }, !none);

  let content = null;
  if (overview && data) {
    if (Plane && frame && measure) content = <Plane {...{ byLevel, span, frame, measure }} />;
    else {
      const other = Empty ? (
        <Empty overview={overview} />
      ) : List ? (
        <List overview={overview} data={data} />
      ) : (
        again && <NoPart again={again} />
      );
      content = other && (
        <>
          <Bar overview={overview} zooms={!none} />
          {other}
        </>
      );
    }
  } else if (error) {
    content = (
      <>
        <Bar />
        <Lost error={error} onAgain={reload} />
      </>
    );
  }
  return (
    <Screen title="Map" ready={!!content}>
      <div ref={ref} className="mp-root" aria-busy={!content || isComing}>
        {content}
      </div>
    </Screen>
  );
}
