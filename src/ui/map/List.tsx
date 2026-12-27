import { useState } from 'react';
import type { Overview } from '../../knowledge-types';
import { AUTO } from '../../map-days';
import { Link } from '../app/Link';
import { getHere } from '../app/nav';
import { to } from '../app/route';
import { count } from '../shared/count';
import { Drop } from '../shared/Drop';
import { Icon } from '../shared/icons';
import { Values } from '../shared/Values';
import { ago, full, useMinute } from '../shared/when';
import { useRelated } from '../stash/useRelated';
import type { MapData, SignData, Small } from './model';
import { Calm } from './Calm';
import { spanOf } from './span';
import { placeOf, REST } from './ways';

interface RowData extends Small {
  at: string;
  state: string;
  weak: boolean;
}
/** Above this many the first five are shown, the others unfold. */
const FOLD_FROM = 8;
const FOLD_TO = 5;

/** The open row, for the way back from a stash that was opened out of it. */
let lastOpen = '';

/** What belongs to a stash, with the reason, under its row. */
function Ties({ id }: { id: string }) {
  const { data, error } = useRelated(id);
  const [all, setAll] = useState(false);
  if (!data) return error ? <p className="mp-tie">{error.message}</p> : null;
  const { related, ready } = data;
  if (related.length === 0) {
    return <p className="mp-tie">{ready ? 'Nothing belongs to it' : 'Still being built'}</p>;
  }
  const shown = all || related.length <= FOLD_FROM ? related : related.slice(0, FOLD_TO);
  return (
    <>
      {shown.map((tie) => (
        <Link
          key={tie.id}
          to={to.stash(tie.id)}
          className="mp-tie"
          title={tie.name}
          data-key={`${id} ${tie.id}`}
        >
          <b dir="auto">{tie.sign}</b>
          <span>{tie.ended ? `ended, ${tie.why}` : tie.why}</span>
        </Link>
      ))}
      {shown.length < related.length && (
        <button type="button" className="mp-tie" onClick={() => setAll(true)}>
          <b>+{count(related.length - shown.length)}</b>
        </button>
      )}
    </>
  );
}

function Row({ row, open, onToggle }: { row: RowData; open: boolean; onToggle?: () => void }) {
  const { id, sign, name, change, at, state, weak } = row;
  const values = change?.values ?? [];
  return (
    <li className={['mp-item', change && 'hot', open && 'on'].filter(Boolean).join(' ')}>
      <div className="mp-item-top">
        <Link to={placeOf(row)} className="mp-item-link" title={name} data-key={id}>
          <span className="mp-item-name">
            <b dir="auto">{sign}</b>
            <span title={full(at)}>
              {change?.kind === 'new' && <b className="mp-new">New </b>}
              {ago(at)}
            </span>
          </span>
          {values.length > 0 ? (
            <span className="mp-item-values">
              <Values values={values} />
              {!!change?.more && <span>+{change.more}</span>}
            </span>
          ) : (
            state && (
              <span className={weak ? 'mp-item-state mp-weak' : 'mp-item-state'} dir="auto">
                {state}
              </span>
            )
          )}
        </Link>
        {onToggle && (
          <button
            type="button"
            className="mp-item-more"
            aria-expanded={open}
            aria-label={`What belongs to ${sign}`}
            title="What belongs to it"
            onClick={onToggle}
          >
            <Icon name="down" />
          </button>
        )}
      </div>
      {open && (
        <div className="mp-ties">
          <Ties id={id} />
        </div>
      )}
    </li>
  );
}

const bySize = (a: SignData, b: SignData) => b.size - a.size || a.cell - b.cell;
const byChange = (a: SignData, b: SignData) => Date.parse(b.updated) - Date.parse(a.updated);

/**
 * The same without a plane: on the phone, in a small window, and while the map
 * is being built. What changed, the main stashes, the names of the others.
 */
export function List({ overview, data }: { overview: Overview; data: MapData }) {
  useMinute();
  const { ready, changed, changed_total: total } = overview;
  // Further changes. Within a time nobody knows how many of them are in it.
  const rest = overview.window ? 0 : total - changed.length;
  const [open, setOpen] = useState(() => (getHere().how === 'back' ? lastOpen : ''));
  const toggle = (id: string) => {
    lastOpen = open === id ? '' : id;
    setOpen(lastOpen);
  };
  const rows = (list: RowData[]) => (
    <ul className="mp-rows">
      {list.map((row) => (
        <Row
          key={row.id}
          row={row}
          open={open === row.id}
          onToggle={ready ? () => toggle(row.id) : undefined}
        />
      ))}
    </ul>
  );
  const weak = new Map(data.signs.map((sign) => [sign.id, sign.weak]));
  const news = data.news.map((change) => ({
    ...change,
    change,
    weak: weak.get(change.id) ?? true,
  }));
  const span = spanOf(overview.window);
  const calm = data.signs
    .filter(({ change }) => !change)
    .sort(span === AUTO ? byChange : bySize)
    .map((sign) => ({ ...sign, at: sign.updated }));
  const { more, ended } = data.foot;
  const others = data.foot.items.filter(({ change }) => !change);
  const isOpen = [...news, ...calm].some(({ id }) => id === open);
  if (ready && span !== 'all' && news.length + calm.length + others.length === 0) {
    return (
      <>
        <Calm span={span} />
        <Drop className="mp-drop" />
      </>
    );
  }
  return (
    <div className={isOpen ? 'mp-list mp-picked t-scroll' : 'mp-list t-scroll'} data-scroll="map">
      {!ready && (
        <p className="mp-note" role="status">
          Building the map…
        </p>
      )}
      {news.length > 0 && rows(news)}
      {rest > 0 && (
        <Link to={to.start({ view: 'table', only: 'changed' })} className="mp-note">
          +{count(rest)} changed
        </Link>
      )}
      {calm.length > 0 && (
        <>
          {news.length > 0 && (
            <h2 className="mp-head">
              {/* Within a number of days all of them changed. */}
              {span === 'all' || span === AUTO ? 'Unchanged' : 'Seen'} <small>{calm.length}</small>
            </h2>
          )}
          {rows(calm)}
        </>
      )}
      {ready && others.length + more + ended > 0 && (
        <>
          <h2 className="mp-head">
            Not on the map <small>{count(others.length + more)}</small>
          </h2>
          <div className="mp-names">
            {others.map((stash) => (
              <Link
                key={stash.id}
                to={placeOf(stash)}
                dir="auto"
                title={stash.name}
                data-key={stash.id}
              >
                {stash.sign}
              </Link>
            ))}
            {more > 0 && (
              <Link to={REST.more.route} title={REST.more.title} data-key="more">
                +{count(more)}
              </Link>
            )}
            {ended > 0 && (
              <Link to={REST.ended.route} title={REST.ended.title} data-key="ended">
                {count(ended)} ended
              </Link>
            )}
          </div>
        </>
      )}
      <Drop className="mp-drop" />
    </div>
  );
}
