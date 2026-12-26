import type { KeyboardEvent } from 'react';
import { api } from '../../api';
import type { StashQuery } from '../../types';
import { ONLY, type StartRoute } from '../app/route';
import { useApp } from '../app/store';
import { useLoad } from '../app/useLoad';
import { count } from '../shared/count';
import { Icon } from '../shared/icons';
import { Menu, MenuItem, MenuLine } from '../shared/Menu';
import { since as sinceDay } from '../shared/when';
import { queryOf, wordOf, WORDS } from './queries';
import { loadNow } from './rows';
import { TagItems } from './TagItems';

export type Choice = Pick<StartRoute, 'only' | 'tag'>;

const countOf = async (query: StashQuery) => (await api.findStashes({ ...query, limit: 1 })).total;

/** The choices with their numbers, asked for when the menu opens. */
function Choices({ route, since, onChoose }: Omit<Props, 'total'>) {
  const { favorites } = useApp();
  const { data } = useLoad('table-counts', async () => {
    const ask = (only: StartRoute['only']) => countOf(queryOf({ only, tag: '' }));
    const [all, changed, fav, archived, ended] = await Promise.all([
      ask(''),
      ask('changed'),
      // Not the number of stars: one may belong to a stash that is gone.
      favorites.size ? loadNow([...favorites]).then((rows) => rows.length) : 0,
      ask('archived'),
      ask('ended'),
    ]);
    return { '': all, changed, fav, archived, ended };
  });
  const words = { ...WORDS, changed: `Changed ${since ? sinceDay(since) : ''}` };
  return (
    <>
      {(['', ...ONLY] as const).map((only) => {
        const on = !route.tag && route.only === only;
        return (
          <MenuItem
            key={only}
            on={on}
            hint={data ? count(data[only]) : ''}
            disabled={!on && data?.[only] === 0}
            onSelect={() => onChoose({ only, tag: '' })}
          >
            {only ? words[only] : 'All'}
          </MenuItem>
        );
      })}
      <MenuLine />
      <TagItems current={route.tag} onPick={(tag) => onChoose({ only: '', tag })} />
    </>
  );
}

interface Props {
  route: StartRoute;
  /** Undefined until it is known. */
  total: number | undefined;
  since: string;
  onChoose: (choice: Choice) => void;
}

/** Letters typed anywhere in the menu go into its field. */
function toField(event: KeyboardEvent<HTMLElement>): void {
  if (event.key.length !== 1 || event.key === ' ' || event.target instanceof HTMLInputElement) {
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const menu = (event.target as Element).closest('[role="menu"]');
  menu?.querySelector('input')?.focus({ preventScroll: true });
}

/** "All 89 ⌄": what the table shows, the choice of something else, and × back to all. */
export function Filter({ route, total, since, onChoose }: Props) {
  const word = wordOf(route);
  return (
    <div className="tb-filter" onKeyDown={toField}>
      <Menu
        label="Filter"
        worded
        className="tb-menu"
        button={(props) => (
          <button {...props} className="tb-lead" title={word || 'Filter'}>
            <b className="t-cut" dir="auto">
              {word || 'All'}
            </b>
            <span>{total !== undefined && count(total)}</span>
            <Icon name="down" size={13} />
          </button>
        )}
      >
        <Choices route={route} since={since} onChoose={onChoose} />
      </Menu>
      {word && (
        <button
          type="button"
          className="t-ib"
          aria-label="Show all"
          title="Show all"
          onClick={() => onChoose({ only: '', tag: '' })}
        >
          <Icon name="x" />
        </button>
      )}
    </div>
  );
}
