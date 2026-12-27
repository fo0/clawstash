import { Link } from '../app/Link';
import { back, to } from '../app/useRoute';
import { count } from '../shared/count';
import { partsOf } from '../shared/words';
import { change } from './address';
import type { Hits } from './useSearch';

/** The limits of the server (`_search-query.ts`), which finds nothing beyond them. */
const MAX_LENGTH = 2000;
const MAX_WORDS = 50;

function limitOf(query: string): string {
  if (query.length > MAX_LENGTH) return `Too long: at most ${count(MAX_LENGTH)} characters`;
  const words = Math.max(query.split(/\s+/).length, partsOf(query).length);
  return words > MAX_WORDS ? `Too long: at most ${MAX_WORDS} words` : '';
}

export function Nothing({ hits }: { hits: Pick<Hits, 'query' | 'tag' | 'match'> }) {
  const { query, tag, match } = hits;
  const nothing = !match && !tag ? limitOf(query) || 'No word to search for' : '';
  return (
    <div className="sr-nothing">
      <h2>
        {nothing || (
          <>
            Nothing for “<bdi>{query}</bdi>”
          </>
        )}
      </h2>
      <div className="t-acts">
        {tag && (
          <button type="button" className="t-btn main" onClick={() => change({ tag: '' })}>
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
