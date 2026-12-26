import { useState, type KeyboardEvent } from 'react';
import { Link } from '../app/Link';
import type { Route } from '../app/route';
import { count } from './names';

/**
 * Thin bars, one per day or run, in one colour. The words of a bar stand below
 * them while the pointer or the arrow keys are on it; a screen reader gets the
 * whole as one sentence and each bar with the arrows.
 *
 *     <Bars label="Reads per day" bars={…} from="4 Dec" to="today" numbers />
 */
export interface Bar {
  key: string;
  value: number;
  /** "4 Dec: 26 reads, 2 writes" */
  says: string;
  /** Something went wrong there: a hollow bar over the full height. */
  bad?: boolean;
}
/** A day with one call is not a tower. */
const LEAST = 3;

interface Props {
  label: string;
  bars: readonly Bar[];
  from: string;
  to: string;
  /** The value over each bar, where they are wide enough. */
  numbers?: boolean;
  className?: string;
}

export function Bars({ label, bars, from, to, numbers, className = '' }: Props) {
  const [at, setAt] = useState<number | null>(null);
  const last = bars.length - 1;
  const on = at === null ? null : Math.min(at, last);
  const most = Math.max(LEAST, ...bars.map(({ value }) => value));
  const now = bars[on ?? last];
  if (!now) return null;
  // The tallest one leaves room for its number.
  const height = (value: number) =>
    numbers ? `calc((100% - 16px) * ${value / most})` : `${(value / most) * 100}%`;
  const top = bars.find(({ value }) => value === most);

  const move = (event: KeyboardEvent) => {
    const here = on ?? last;
    const next = {
      ArrowLeft: here - 1,
      ArrowDown: here - 1,
      ArrowRight: here + 1,
      ArrowUp: here + 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    setAt(Math.min(last, Math.max(0, next)));
  };
  return (
    <div className={`se-chart ${className}`}>
      <div
        className="se-bars"
        role="slider"
        tabIndex={0}
        aria-label={`${label}, ${from} to ${to}${top ? `. Most: ${top.says}` : ''}`}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={on ?? last}
        aria-valuetext={now.says}
        onKeyDown={move}
        onFocus={() => setAt((now) => now ?? last)}
        onBlur={() => setAt(null)}
        // A finger always leaves; its bar stays until something else is touched.
        onPointerLeave={({ pointerType }) => pointerType === 'mouse' && setAt(null)}
      >
        {bars.map(({ key, value, bad }, index) => (
          <span
            key={key}
            className={`se-bar ${bad ? 'hot' : value ? '' : 'off'} ${index === on ? 'on' : ''}`}
            onPointerEnter={() => setAt(index)}
          >
            {numbers && value > 0 && <b>{count(value)}</b>}
            <i style={{ height: bad ? '100%' : height(value) }} />
          </span>
        ))}
      </div>
      <p className="se-axis" aria-hidden="true">
        <span>{from}</span>
        {on === null ? <span>{label}</span> : <b>{now.says}</b>}
        <span>{to}</span>
      </p>
    </div>
  );
}

/** Names with a thin bar and their number, the largest first. */
export interface Rank {
  key: string;
  name: string;
  /** A few faint words behind the name. */
  more?: string;
  value: number;
  to?: Route;
}

export function Ranks({ label, ranks }: { label: string; ranks: readonly Rank[] }) {
  const most = Math.max(1, ...ranks.map(({ value }) => value));
  return (
    <ul className="se-ranks" aria-label={label}>
      {ranks.map(({ key, name, more, value, to }) => (
        <li key={key} className="se-rank">
          <span className="se-rank-name" title={name}>
            {to ? <Link to={to}>{name}</Link> : name}
            {more && <small>{more}</small>}
          </span>
          <span className="se-rank-bar" aria-hidden="true">
            {value > 0 && <i style={{ width: `${(value / most) * 100}%` }} />}
          </span>
          <b>{count(value)}</b>
        </li>
      ))}
    </ul>
  );
}
