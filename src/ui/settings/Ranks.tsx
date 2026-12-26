import { Link } from '../app/Link';
import type { Route } from '../app/route';
import { count } from '../shared/count';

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
          <span className="se-rank-name" dir="auto" title={name}>
            {to ? <Link to={to}>{name}</Link> : name}
            {more && <small dir="auto">{more}</small>}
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
