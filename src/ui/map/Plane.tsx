import { useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { useShown } from '../app/shown';
import { part } from '../shared/part';
import { Calm } from './Calm';
import { Foot } from './Foot';
import type { Frame } from './layout';
import { Lines } from './Lines';
import { Sign } from './Sign';
import { levelOf, SPANS } from './span';
import type { Direction } from './spots';
import { useChoice, useRelated } from './useChoice';
import type { Shown } from './useKept';
import { usePlans } from './usePlans';
import { useRest } from './useRest';
import { useZoom } from './useZoom';
import { useMapView } from './view';
import type { Measure } from './words';
import { castOf } from './zoom/cast';
import { scoreOf } from './zoom/score';

const closerPart = part(() => import('./closer'));

interface Props {
  byLevel: readonly (Shown | undefined)[];
  /** The time that is asked for. */
  span: string;
  frame: Frame;
  measure: Measure;
}

/** Running stashes within the time. */
const insideOf = ({ overview: { window, total, ended } }: Shown) => window?.inside ?? total - ended;

/**
 * The map: signs, lines, the names at the foot, for every level at once. React
 * draws where it rests, the engine moves it from there (`useZoom`). One stop for
 * Tab; arrows go from sign to sign, Enter opens (every name is a link), Esc lets
 * the sign go.
 */
export function Plane({ byLevel, span, frame, measure }: Props) {
  const { Bar } = useMapView();
  const plane = useRef<HTMLDivElement>(null);
  const aim = levelOf(span);
  const [rested, setRested] = useState(aim);
  const level = byLevel[rested] ? rested : byLevel.findIndex(Boolean);
  const { overview } = byLevel[level]!;
  const plans = usePlans(byLevel, level, frame, measure);
  const plan = plans[level]!;

  const cast = useMemo(() => castOf(plans, measure), [plans, measure]);
  const inside = JSON.stringify(byLevel.map((it) => it && insideOf(it)));
  const score = useMemo(
    () => scoreOf(cast, JSON.parse(inside) as (number | undefined)[], Date.now()),
    [cast, inside],
  );
  const rest = useRest();
  const { id, letGo, handlers } = useChoice(plane, rest);
  useZoom({
    ...{ plane, frame, score, level, span, rest },
    onStart: letGo,
    onRest: setRested,
  });

  const related = useRelated(id);
  // After the first picture. Without it the map stays as it is; the next visit asks again.
  const closer = closerPart.use(useShown());
  const chosen = useMemo(() => {
    if (!id || !closer || !plan.keys.includes(id)) return null;
    return closer.chosenOf(id, plan, related, measure);
  }, [id, plan, related, measure, closer]);
  const [last, setLast] = useState('');
  const tabStop = plan.keys.includes(last) ? last : (plan.keys[0] ?? '');

  const isEmpty = (at: number) => plans[at]?.keys.length === 0;
  const empty = [aim, level].find(isEmpty) ?? plans.findIndex((_, at) => isEmpty(at));
  const wider = SPANS.filter((_, at) => at < empty && plans[at] && !isEmpty(at)).at(-1);

  const onKeyDown = (event: KeyboardEvent) => {
    const direction = /^Arrow(Up|Down|Left|Right)$/.exec(event.key)?.[1] as Direction | undefined;
    if (!direction || event.ctrlKey || event.metaKey || event.altKey) return;
    const at = (event.target as HTMLElement).closest<HTMLElement>('[data-key]')?.dataset.key;
    event.preventDefault();
    // Without one the sign with the focus went, and the plane has it (`keepFocus.ts`).
    const next = at ? closer?.nextSpot(closer.spotsOf(plan), at, direction) : tabStop;
    if (!next) return;
    plane.current
      ?.querySelector<HTMLElement>(`[data-key="${CSS.escape(next)}"]:not([hidden], [hidden] *)`)
      ?.focus({ preventScroll: true });
  };
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    setLast(event.target.closest<HTMLElement>('[data-key]')?.dataset.key ?? '');
    handlers.onFocus(event);
  };

  return (
    <>
      <Bar overview={overview}>{closer && chosen && <closer.ReasonRow chosen={chosen} />}</Bar>
      {/* Only listens to what bubbles up from the links inside. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={plane}
        className={chosen ? 'mp-plane mp-picked' : 'mp-plane'}
        role="group"
        aria-label="Map"
        aria-busy={level !== aim}
        {...handlers}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        style={{
          height: frame.height,
          ['--mp-body' as string]: `${frame.body.size}px/${frame.body.line}px`,
          ['--mp-small' as string]: `${frame.small.size}px/${frame.small.line}px`,
          ['--mp-side' as string]: `${frame.pad.x}px`,
        }}
      >
        <div className="mp-stage" data-t="stage" style={{ height: frame.plane }}>
          <Lines lines={cast.lines} level={level} chosen={chosen?.id} />
          <ul>
            {cast.signs.map((piece) => {
              const isHere = !!piece.places[level];
              return (
                <Sign
                  key={piece.key}
                  piece={piece}
                  level={level}
                  {...(isHere ? chosen?.moods.get(piece.key) : undefined)}
                  reason={isHere ? chosen?.onSign.get(piece.key) : undefined}
                  tabStop={tabStop}
                />
              );
            })}
          </ul>
          {closer && chosen && <closer.Reasons chosen={chosen} />}
        </div>
        <Foot {...{ foot: cast.foot, level, frame, chosen, tabStop }} />
        {empty >= 0 && <Calm span={SPANS[empty]} wider={wider} isHere={isEmpty(level)} />}
      </div>
      {closer && <closer.Drop className="mp-drop" />}
    </>
  );
}
