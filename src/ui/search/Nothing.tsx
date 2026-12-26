import { Link } from '../app/Link';
import { back, to } from '../app/useRoute';
import type { Hits } from './useSearch';

export function Nothing({ hits, onAllTags }: { hits: Hits; onAllTags: () => void }) {
  const { query, tag, match } = hits;
  return (
    <div className="sr-nothing">
      <h2>{match || tag ? `Nothing for “${query}”` : 'No word to search for'}</h2>
      <div className="t-acts">
        {tag && (
          <button type="button" className="t-btn main" onClick={onAllTags}>
            All tags
          </button>
        )}
        <Link to={to.fresh()} className="t-btn">
          New stash
        </Link>
        <button type="button" className="t-btn" onClick={back}>
          Clear
        </button>
      </div>
    </div>
  );
}

interface FailedProps {
  what: string;
  error: Error;
  onAgain: () => void;
}

/** One line; what was there stays. */
export function Failed({ what, error, onAgain }: FailedProps) {
  return (
    <div className="sr-failed" role="alert">
      <span title={error.message}>{what}</span>
      <button type="button" className="t-btn" onClick={onAgain}>
        Try again
      </button>
    </div>
  );
}
