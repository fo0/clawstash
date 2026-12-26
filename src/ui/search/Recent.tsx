import { useState } from 'react';
import { isModifiedClick } from '../../utils/link-click';
import { loadRecentSearches, saveRecentSearches } from '../../utils/recent-searches';
import { loadRecentViews } from '../../utils/recent-views';
import { Link } from '../app/Link';
import { replace, to } from '../app/useRoute';
import { useWalk } from './useWalk';

/** Under the empty field: what was searched and read lately. */
export function Recent() {
  const [searches, setSearches] = useState(loadRecentSearches);
  const [views] = useState(loadRecentViews);
  const [at, setAt] = useState('');
  const keys = [...searches.map((q) => `search ${q}`), ...views.map(({ id }) => `view ${id}`)];
  const walk = useWalk({ keys, at, choose: setAt });
  const shared = (key: string) => ({
    'data-key': key,
    className: key === at ? 'sr-row on' : 'sr-row',
    'aria-current': key === at || undefined,
    tabIndex: key === (at || keys[0]) ? 0 : -1,
    onFocus: () => setAt(key),
  });

  if (keys.length === 0) return null;
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- arrows of the links in it
    <div
      className="sr-recent t-scroll"
      data-scroll="recent"
      ref={walk.box}
      onKeyDown={walk.onKeyDown}
    >
      {searches.length > 0 && (
        <section>
          <h2 className="sr-group">
            Searches
            <button
              type="button"
              className="t-btn ghost"
              aria-label="Clear recent searches"
              onClick={() => {
                saveRecentSearches([]);
                setSearches([]);
              }}
            >
              Clear
            </button>
          </h2>
          {searches.map((q) => (
            <Link
              key={q}
              {...shared(`search ${q}`)}
              to={to.search(q)}
              title={q}
              onClick={(event) => {
                if (isModifiedClick(event)) return;
                // Still the same search: Back leads to where it was begun.
                event.preventDefault();
                replace(to.search(q));
              }}
            >
              <span className="t-cut" dir="auto">
                {q}
              </span>
            </Link>
          ))}
        </section>
      )}
      {views.length > 0 && (
        <section>
          <h2 className="sr-group">Read lately</h2>
          {views.map(({ id, title }) => (
            <Link key={id} {...shared(`view ${id}`)} to={to.stash(id)} hit title={title}>
              <span className="t-cut" dir="auto">
                {title}
              </span>
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}
