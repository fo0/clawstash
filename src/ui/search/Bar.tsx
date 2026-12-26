import { useMemo } from 'react';
import type { SearchHit } from '../../types';
import { count as written, some } from '../shared/count';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import type { Hits } from './useSearch';

const MOST_TAGS = 30;

/** The tags of the hits, the most frequent first. */
function tagsOf(stashes: readonly SearchHit[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const { tags } of stashes) {
    for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts].sort(([a, n], [b, m]) => m - n || a.localeCompare(b)).slice(0, MOST_TAGS);
}

interface Props {
  hits: Hits | undefined;
  tag: string;
  onTag: (tag: string) => void;
}

/** How many there are, what was not found, and the tag they are cut down to. */
export function Bar({ hits, tag, onTag }: Props) {
  const tags = useMemo(() => tagsOf(hits?.stashes ?? []), [hits]);
  return (
    <div className="sr-bar">
      <span role="status" className="sr-count">
        {!!hits?.total && (
          <>
            <b>{some(hits.total, 'stash', 'stashes')}</b>
            {hits.match === 'any' && (
              <span title="These have some of the words"> none with all words</span>
            )}
          </>
        )}
      </span>
      {tag ? (
        <button
          type="button"
          className="t-btn on sr-tag"
          title="Remove the tag filter"
          aria-label={`Remove the tag filter ${tag}`}
          onClick={() => onTag('')}
        >
          <span className="t-cut">{tag}</span> <Icon name="x" size={13} />
        </button>
      ) : (
        tags.length > 0 && (
          <Menu
            label="Tag"
            worded
            side="right"
            button={(props) => (
              <button {...props} className="t-btn ghost sr-tag" title="Only hits with a tag">
                Tag <Icon name="down" size={14} />
              </button>
            )}
          >
            {tags.map(([name, count]) => (
              <MenuItem
                key={name}
                // Counted in the hits that are here.
                hint={hits?.next ? undefined : written(count)}
                onSelect={() => onTag(name)}
              >
                {name}
              </MenuItem>
            ))}
          </Menu>
        )
      )}
    </div>
  );
}
