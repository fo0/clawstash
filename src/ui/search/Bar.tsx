import { useMemo } from 'react';
import type { SearchHit } from '../../types';
import { count as written, some } from '../shared/count';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import { change } from './address';
import { TagFilter } from './TagFilter';
import type { Hits } from './useSearch';
import { ViewSwitch } from './ViewSwitch';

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
}

/** The hits are those of a wider search. */
export const NotAll = () => <span title="These have some of the words">none with all words</span>;

/** List or map, how many there are, what was not found, and the tag they are cut down to. */
export function Bar({ hits, tag }: Props) {
  const tags = useMemo(() => tagsOf(hits?.stashes ?? []), [hits]);
  return (
    <div className="sr-bar">
      <ViewSwitch view="list" />
      <span role="status" className="sr-count">
        {!!hits?.total && (
          <>
            <b>{some(hits.total, 'stash', 'stashes')}</b>
            {hits.match === 'any' && (
              <>
                {' '}
                <NotAll />
              </>
            )}
          </>
        )}
      </span>
      {tag ? (
        <TagFilter tag={tag} />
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
                onSelect={() => change({ tag: name })}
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
