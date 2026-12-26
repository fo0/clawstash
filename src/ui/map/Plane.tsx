import { useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import type { Overview } from '../../knowledge-types';
import { useShown } from '../app/shown';
import { Bar } from './Bar';
import { Foot } from './Foot';
import type { Frame, Path } from './layout';
import type { MapData } from './model';
import { part } from '../shared/part';
import { planOf } from './plan';
import { Sign } from './Sign';
import type { Direction } from './spots';
import { useChoice, useRelated } from './useChoice';
import type { Measure } from './words';

const STRONG = 0.4;

function Lines({ paths, chosen }: { paths: readonly Path[]; chosen: string | undefined }) {
  return (
    <svg className="mp-lines" aria-hidden="true">
      {paths.map(({ a, b, weight, from, to }) => {
        const on = chosen === a || chosen === b;
        const strong = weight >= STRONG;
        return (
          <g key={`${a} ${b}`} className={chosen ? `mp-path ${on ? 'on' : 'dim'}` : 'mp-path'}>
            <line
              {...{ x1: from.x, y1: from.y, x2: to.x, y2: to.y }}
              strokeWidth={on ? 2 : strong ? 2.25 : 1.25}
            />
            {[from, to].map(({ x, y }, end) => (
              <circle key={end} cx={x} cy={y} r={!on && strong ? 3.5 : 3} />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

const closerPart = part(() => import('./closer'));

interface Props {
  overview: Overview;
  data: MapData;
  frame: Frame;
  measure: Measure;
}

/**
 * The map: signs, lines, the names at the foot. One stop for Tab; arrows go from
 * sign to sign, Enter opens (every name is a link), Esc lets the sign go.
 */
export function Plane({ overview, data, frame, measure }: Props) {
  const plane = useRef<HTMLDivElement>(null);
  const plan = useMemo(() => planOf(data, frame, measure), [data, frame, measure]);
  const { id, handlers } = useChoice(plane);
  const related = useRelated(id);
  // After the first picture. Without it the map stays as it is; the next visit asks again.
  const closer = closerPart.use(useShown(), false);
  const chosen = useMemo(() => {
    if (!id || !closer || !plan.keys.includes(id)) return null;
    return closer.chosenOf(id, plan, related, measure);
  }, [id, plan, related, measure, closer]);
  const [last, setLast] = useState('');
  const tabStop = plan.keys.includes(last) ? last : (plan.keys[0] ?? '');

  const onKeyDown = (event: KeyboardEvent) => {
    const direction = /^Arrow(Up|Down|Left|Right)$/.exec(event.key)?.[1] as Direction | undefined;
    if (!direction || event.ctrlKey || event.metaKey || event.altKey) return;
    const at = (event.target as HTMLElement).closest<HTMLElement>('[data-key]')?.dataset.key;
    if (!at) return;
    event.preventDefault();
    const next = closer?.nextSpot(closer.spotsOf(plan), at, direction);
    if (!next) return;
    plane.current
      ?.querySelector<HTMLElement>(`[data-key="${CSS.escape(next)}"]`)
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
        {...handlers}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        style={{
          height: frame.height,
          ['--mp-body' as string]: `${frame.body.size}px/${frame.body.line}px`,
          ['--mp-small' as string]: `${frame.small.size}px/${frame.small.line}px`,
          ['--mp-pad' as string]: `${frame.pad.y}px ${frame.pad.x}px`,
          ['--mp-side' as string]: `${frame.pad.x}px`,
        }}
      >
        <Lines paths={plan.paths} chosen={chosen?.id} />
        <ul>
          {plan.signs.map((placed) => (
            <Sign
              key={placed.sign.id}
              {...placed}
              {...chosen?.moods.get(placed.sign.id)}
              reason={chosen?.onSign.get(placed.sign.id)}
              tabStop={tabStop}
            />
          ))}
        </ul>
        {closer && chosen && <closer.Reasons chosen={chosen} />}
        <Foot plan={plan} chosen={chosen} tabStop={tabStop} />
      </div>
      {closer && <closer.Drop className="mp-drop" />}
    </>
  );
}
