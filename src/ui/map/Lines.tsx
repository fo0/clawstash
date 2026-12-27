import { memo } from 'react';
import { homeOf, type Cast } from './zoom/cast';

const STRONG = 0.4;

interface Props {
  lines: Cast['lines'];
  level: number;
  chosen: string | undefined;
}

/** The lines of all levels; those of the others wait unseen. */
export const Lines = memo(function Lines({ lines, level, chosen }: Props) {
  return (
    <svg className="mp-lines" aria-hidden="true">
      {lines.map((line) => {
        const { a, b, weight } = line.what;
        const [x1, y1, x2, y2] = homeOf(line, level);
        const isHere = !!line.places[level];
        const on = chosen === a || chosen === b;
        const strong = weight >= STRONG;
        return (
          <g
            key={line.key}
            data-t={line.key}
            className={chosen && isHere ? `mp-path ${on ? 'on' : 'dim'}` : 'mp-path'}
            visibility={isHere ? undefined : 'hidden'}
          >
            <line {...{ x1, y1, x2, y2 }} strokeWidth={on ? 2 : strong ? 2.25 : 1.25} />
            {[
              [x1, y1],
              [x2, y2],
            ].map(([x, y], end) => (
              <circle key={end} cx={x} cy={y} r={!on && strong ? 3.5 : 3} />
            ))}
          </g>
        );
      })}
    </svg>
  );
});
