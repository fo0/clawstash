import { useMemo, type ReactNode } from 'react';
import { Screen } from '../app/Screen';
import { useKeys } from '../app/useKeys';
import { NoPart } from '../shared/NoPart';
import { part } from '../shared/part';
import { barOf, frameOf } from './layout';
import { Lost } from './Lost';
import { zoom } from './span';
import type { Shown } from './useKept';
import { useMeasure } from './useMeasure';
import { useRoom } from './useRoom';
import { useMapView } from './view';
import './map.css';
import './bar.css';
import './sign.css';
import './list.css';
import './hits.css';

/** The list is for a window too low for the plane, and for a map still being built. */
const plane = part(() => import('./Plane'));
const list = part(() => import('./List'));
/** The bar of the app, which is about as high on every window. */
const TOP = 52;
// Beside the answer, not after it.
const { innerWidth, innerHeight } = window;
(frameOf(innerWidth, innerHeight - TOP - barOf(innerWidth)) ? plane : list).soon();

interface Props {
  title: string;
  className?: string;
  byLevel: readonly (Shown | undefined)[];
  /** What is shown now, if it can be. */
  here: Shown | undefined;
  /** What is asked for is still on its way. */
  isComing: boolean;
  error: Error | undefined;
  reload: () => void;
  /** There is nothing to put on a map, and what stands there then, once that is loaded. */
  isNone: boolean;
  none: ReactNode;
  /** As long as nothing can be shown. */
  waiting?: ReactNode;
}

/** The map as a screen: the plane or its rows, below the row of its `MapView`. */
export function MapBody(props: Props) {
  const { title, className, byLevel, here, isComing, error, reload, isNone, none, waiting } = props;
  const { time, Bar } = useMapView();
  const span = time.use();
  const [ref, size] = useRoom();
  const measure = useMeasure();
  const { width = 0, height = 0 } = size ?? {};
  const frame = useMemo(() => frameOf(width, height), [width, height]);

  const { overview, data } = here ?? {};
  const flat = !!size && !isNone && (!frame || overview?.ready === false);
  const forFlat = list.useLoaded(flat);
  const forPlane = plane.useLoaded(!!size && !isNone && !flat);
  const List = forFlat.it?.List;
  const Plane = forPlane.it?.Plane;
  const again = forFlat.again ?? forPlane.again;
  const zoomIn = () => zoom(time, 1);
  useKeys({ '+': zoomIn, '=': zoomIn, '-': () => zoom(time, -1) }, !isNone);

  let content: ReactNode = null;
  let isThere = true;
  if (overview && data) {
    if (Plane && frame && measure) content = <Plane {...{ byLevel, span, frame, measure }} />;
    else {
      const other = isNone ? (
        none
      ) : List ? (
        <List overview={overview} data={data} />
      ) : (
        again && <NoPart again={again} />
      );
      isThere = !!other;
      // The row also while the rest is on its way: its height decides what that is (`useRoom.ts`),
      // and without it the answer would change with every drawing.
      content = (
        <>
          <Bar overview={overview} zooms={!isNone} />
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
  } else isThere = false;
  return (
    <Screen title={title} ready={isThere}>
      <div
        ref={ref}
        className={className ? `mp-root ${className}` : 'mp-root'}
        aria-busy={!isThere || isComing}
      >
        {content || waiting}
      </div>
    </Screen>
  );
}
