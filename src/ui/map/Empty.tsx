import type { Overview } from '../../knowledge-types';
import { Link } from '../app/Link';
import { to } from '../app/route';
import { count } from '../shared/count';
import { Drop } from '../shared/Drop';

/** Nothing to put on a map. */
export function Empty({ overview: { total, ended } }: { overview: Overview }) {
  return (
    <div className="t-none">
      <p>{total === 0 ? 'No stashes yet' : 'No stash is running'}</p>
      {total === 0 ? (
        <Link to={to.fresh()} className="t-btn main">
          New stash
        </Link>
      ) : (
        <Link to={to.start({ view: 'table', only: 'ended' })} className="t-btn">
          {count(ended)} ended
        </Link>
      )}
      <Drop className="mp-drop" />
    </div>
  );
}
