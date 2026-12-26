import { useMemo, useState } from 'react';
import { api } from '../../api';
import type { AccessLogEntry } from '../../types';
import { accessLogCsvFilename } from '../../utils/access-log-csv';
import {
  ACCESS_SOURCES,
  countBySource,
  filterBySource,
  hasMixedSources,
  type AccessSourceFilter,
} from '../../utils/access-log-filter';
import { downloadTextFile } from '../../utils/download';
import { useLoad } from '../app/useLoad';
import { VIA } from '../settings/activity';
import { count } from '../settings/names';
import { Bars } from '../shared/Bars';
import { Icon } from '../shared/icons';
import { ago, full, useMinute } from '../shared/when';
import { barsOf, callerOf, csvOf, doingOf, isRead, LOG_MAX } from './access';
import './access.css';

const FIRST = 12;
const MORE = 100;

/** All the server gives at once: the bars need every call of the 30 days. */
export const useAccessLog = (id: string) =>
  useLoad(`stash/${id}/log`, () => api.getAccessLog(id, LOG_MAX));

/** Who read and wrote this stash: 30 days as bars, below them each call. */
export function AccessPanel({ id }: { id: string }) {
  const { data, error, reload } = useAccessLog(id);
  const now = useMinute();
  const [wanted, setWanted] = useState<AccessSourceFilter>('all');
  const [most, setMost] = useState(FIRST);

  const entries = data ?? [];
  const cut = entries.length >= LOG_MAX;
  const counts = countBySource(entries);
  const mixed = hasMixedSources(counts);
  const source = mixed && wanted !== 'all' && counts[wanted] > 0 ? wanted : 'all';
  const rows = filterBySource(entries, source);
  const oldest = cut ? entries.at(-1)?.timestamp : undefined;
  const bars = useMemo(
    () => barsOf(filterBySource(data ?? [], source), { now, from: oldest }),
    [data, source, now, oldest],
  );
  const left = rows.length - most;

  return (
    <section className="sd-part sd-access" aria-label="Access">
      <header className="sd-head">
        <h2 className="t-h3">Access</h2>
        <button
          type="button"
          className="t-ib"
          aria-label="Export CSV"
          title={`Export ${count(rows.length)} rows as CSV`}
          disabled={rows.length === 0}
          onClick={() =>
            downloadTextFile(accessLogCsvFilename(id), csvOf(rows), 'text/csv;charset=utf-8')
          }
        >
          <Icon name="save" />
        </button>
      </header>
      {!data && error && (
        <div className="sd-failed" role="alert">
          <span>{error.message}</span>
          <button type="button" className="t-btn" onClick={reload}>
            Try again
          </button>
        </div>
      )}
      {data && entries.length === 0 && <p className="t-quiet">No calls yet</p>}
      {entries.length > 0 && (
        <>
          <Bars
            label="Calls per day"
            bars={bars}
            from={bars[0]?.day ?? ''}
            to="today"
            className="sd-chart"
          />
          {mixed && (
            <div className="sd-sources" role="group" aria-label="Source">
              {(['all', ...ACCESS_SOURCES] as const).map((it) => (
                <button
                  key={it}
                  type="button"
                  className={it === source ? 't-filter on' : 't-filter'}
                  aria-pressed={it === source}
                  disabled={it !== 'all' && counts[it] === 0}
                  onClick={() => setWanted(it)}
                >
                  {it === 'all' ? 'All' : VIA[it]}{' '}
                  <b>{count(it === 'all' ? entries.length : counts[it])}</b>
                </button>
              ))}
            </div>
          )}
          <table className="sd-log">
            <colgroup>
              <col className="sd-time" />
              <col className="sd-does" />
              <col />
              <col className="sd-via" />
            </colgroup>
            <thead className="t-hide">
              <tr>
                <th>Time</th>
                <th>Action</th>
                <th>Caller</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, most).map((entry) => (
                <Row key={entry.id} entry={entry} now={now} />
              ))}
            </tbody>
          </table>
          {(left > 0 || cut) && (
            <p className="sd-more">
              {cut && <span className="t-quiet">The last {count(LOG_MAX)} calls</span>}
              {left > 0 && (
                <button
                  type="button"
                  className="t-btn ghost t-end"
                  onClick={() => setMost(most + MORE)}
                >
                  Show {count(Math.min(left, MORE))} more
                </button>
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Row({ entry, now }: { entry: AccessLogEntry; now: number }) {
  const { does, on } = doingOf(entry);
  const { ip, user_agent: agent, timestamp, source } = entry;
  const details = [ip && `IP ${ip}`, agent].filter(Boolean).join('\n');
  return (
    <tr>
      <td title={full(timestamp)}>{ago(timestamp, now)}</td>
      <td className={isRead(entry) ? undefined : 'sd-wrote'} title={on || undefined}>
        {does} {on && <small>{on}</small>}
      </td>
      <td title={details || undefined}>{callerOf(entry)}</td>
      <td>{VIA[source] ?? source}</td>
    </tr>
  );
}
