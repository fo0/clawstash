import type { Activity } from '../../types';
import { api } from '../../api';
import { to } from '../app/route';
import { useLoad } from '../app/useLoad';
import { Bars } from '../shared/Bars';
import { Seg } from '../shared/Seg';
import { since } from '../shared/when';
import { busyDays, dayBars, dayName, ranksOf, readers, VIA } from './activity';
import { cell } from './cell';
import { count, some } from '../shared/count';
import { type PageProps } from './names';
import { Ranks } from './Ranks';
import { Figure, Missing, Tile } from './Tile';

const PERIODS = [7, 30, 90].map((days) => ({ value: String(days), label: `${days} days` }));

/** Tile, strip and page speak of the same days, until the page is reloaded. */
const period = cell('30');

function useActivity() {
  const days = period.use();
  const loaded = useLoad(`activity/${days}`, () => api.getActivity(Number(days)));
  const { data } = loaded;
  const shown = data ? busyDays(data.days) : [];
  const sum = (what: 'reads' | 'writes') => shown.reduce((all, day) => all + day[what], 0);
  const from = shown[0] && since(`${shown[0].day}T12:00`);
  return { loaded, data, days: shown, from, reads: sum('reads'), writes: sum('writes') };
}

export function AgentsLine() {
  const { from, reads, writes } = useActivity();
  return from ? `${some(reads, 'read')}, ${some(writes, 'write')} ${from}` : null;
}

function Chart(props: { days: Activity['days']; what: 'reads' | 'writes'; big?: boolean }) {
  const { days, what, big } = props;
  const [first] = days;
  if (!first) return null;
  return (
    <Bars
      label={what === 'reads' ? 'Reads per day' : 'Writes per day'}
      bars={dayBars(days, what)}
      from={dayName(first.day)}
      to="today"
      numbers={big && days.length <= 31}
      className={big ? `se-big ${what === 'writes' ? 'slim' : ''}` : 'se-grow'}
    />
  );
}

export function AgentsTile() {
  const { loaded, data, days, from, reads, writes } = useActivity();
  return (
    <Tile area="agents" note={from}>
      <Missing of={loaded} />
      {data && (
        <>
          <div className="se-figs">
            <Figure value={count(reads)}>{reads === 1 ? 'read' : 'reads'}</Figure>
            <Figure value={count(writes)}>{writes === 1 ? 'write' : 'writes'}</Figure>
          </div>
          <Chart days={days} what="reads" />
          {data.clients.length > 0 && (
            <ul className="se-lines se-callers">
              {readers(data.clients)
                .slice(0, 3)
                .map((it) => (
                  <li key={`${it.name} ${it.via}`} className="se-line">
                    <b title={it.name}>{it.name}</b>
                    <span className="se-s">{it.name === VIA[it.via] ? '' : VIA[it.via]}</span>
                    <span className="se-r">{some(it.reads, 'read')}</span>
                    <span className="se-r">{some(it.writes, 'write')}</span>
                  </li>
                ))}
            </ul>
          )}
        </>
      )}
    </Tile>
  );
}

export function AgentsPage(_: PageProps) {
  const { loaded, data, days } = useActivity();
  const value = period.use();
  return (
    <div className="se-stack">
      <Seg label="Period" value={value} options={PERIODS} onChange={period.set} />
      <Missing of={loaded} />
      {data && (
        <>
          <Chart days={days} what="reads" big />
          <Chart days={days} what="writes" big />
          <div className="se-two">
            <section className="se-look" aria-label="By agent">
              <h2>By agent</h2>
              {data.clients.length === 0 && <p className="se-none">Nobody yet</p>}
              <Ranks label="Reads by agent" ranks={ranksOf(data.clients)} />
            </section>
            <section className="se-look" aria-label="Most read">
              <h2>Most read</h2>
              {data.top.length === 0 && <p className="se-none">Nothing yet</p>}
              <Ranks
                label="Most read stashes"
                ranks={data.top.map(({ id, sign, reads }) => ({
                  key: id,
                  name: sign,
                  value: reads,
                  to: to.stash(id),
                }))}
              />
            </section>
          </div>
        </>
      )}
    </div>
  );
}
