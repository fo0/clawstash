import type { ReactNode } from 'react';
import { api } from '../../api';
import CommitLink from '../../components/shared/CommitLink';
import type { BackupStashState, Stash } from '../../types';
import { fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';
import { buildCurlCommand } from '../../utils/stash-url';
import { Link } from '../app/Link';
import { useApp } from '../app/store';
import { useLoad } from '../app/useLoad';
import { to } from '../app/useRoute';
import { VIA } from '../settings/activity';
import { count, some } from '../shared/count';
import { Dot } from '../shared/Dot';
import { agoText, full, useMinute } from '../shared/when';
import { callerOf, writerOf } from './access';
import { useAccessLog } from './AccessPanel';
import { rawPath } from './copies';
import { CopyButton, Fact, Part, useRow } from './DetailsParts';
import { tieRows } from './ties';
import type { TabProps } from './useStash';

/** Of what the texts have in common only the closest; all of it stands in the tab "Belongs". */
const TIES = 6;

function Ties({ stash, context }: Pick<TabProps, 'stash' | 'context'>) {
  const phone = useApp().width === 'phone';
  const all = tieRows(stash, context);
  const shown = all.filter((it, i) => it.said || (!phone && i < TIES));
  const total = Math.max(context?.total ?? 0, all.length);
  if (shown.length === 0) return null;
  return (
    <Part
      title="Belongs together"
      more={
        total > shown.length && (
          <Link
            className="t-btn ghost"
            to={to.stash(stash.id, { tab: 'belongs' })}
            title="All that belong together"
            instead
          >
            All {count(total)}
          </Link>
        )
      }
    >
      <ul className="sd-ties">
        {shown.map(({ id, name, why, said, tie }) => (
          <li key={id}>
            <Link className={tie?.ended ? 'sd-tie dim' : 'sd-tie'} to={to.stash(id)} title={name}>
              <b className="t-cut" dir="auto">
                {tie?.sign || name || 'Untitled'}
              </b>
              {tie?.changed && !tie.ended && <Dot label="Changed" />}
              <small className={said ? 't-cut sd-said' : 't-cut'} dir="auto">
                {why}
                {tie?.ended && ' · ended'}
              </small>
            </Link>
          </li>
        ))}
      </ul>
    </Part>
  );
}

const FILES = 8;

/** What it belongs to, what the store knows about it, and where programs find it. */
export function Facts({ stash, context }: Pick<TabProps, 'stash' | 'context'>) {
  const { id, files, version, created_at: created, updated_at: updated } = stash;
  const row = useRow(id);
  const { data: log = [] } = useAccessLog(id);
  const writer = writerOf(log, updated);
  const by = writer && [callerOf(writer), VIA[writer.source]].filter(Boolean).join(', ');
  const size = files.reduce((sum, file) => sum + fileDataSize(file), 0);
  const base = `/api/stashes/${id}`;
  const shown = files.length > FILES + 1 ? files.slice(0, FILES) : files;
  return (
    <div className="sd-column">
      <Ties stash={stash} context={context} />
      <Part title="Stash">
        <dl className="sd-facts-list">
          <Fact label="ID" act={<CopyButton text={id} what="ID" />}>
            <code>{id}</code>
          </Fact>
          <Fact label="Version">
            <Link to={to.stash(id, { tab: 'versions' })} instead title="All versions">
              {version}
            </Link>
          </Fact>
          <Fact label="Updated">
            {full(updated)}
            {by && (
              <small>
                {' '}
                by <bdi>{by}</bdi>
              </small>
            )}
          </Fact>
          <Fact label="Created">{full(created)}</Fact>
          <Fact label="Size">
            {formatBytes(size)}, {some(files.length, 'file')}
          </Fact>
          {row && (
            <Fact label="Read">
              {row.reads === 1 ? 'once' : row.reads ? `${count(row.reads)} times` : 'never'}
            </Fact>
          )}
          <Backup stash={stash} />
        </dl>
      </Part>
      <Part title="Endpoints">
        <dl className="sd-facts-list">
          <Endpoint label="Stash" path={base} name={`…/${id.slice(0, 8)}`} what="stash" />
          {shown.map(({ filename }) => (
            <Endpoint
              key={filename}
              label="File"
              path={rawPath(id, filename)}
              name={
                <>
                  …/<bdi>{filename}</bdi>/raw
                </>
              }
              what={filename}
            />
          ))}
        </dl>
        {files.length > shown.length && (
          <p className="t-quiet sd-rest">and {count(files.length - shown.length)} more files</p>
        )}
      </Part>
    </div>
  );
}

function Endpoint(props: { label: string; path: string; name: ReactNode; what: string }) {
  const { label, path, name, what } = props;
  return (
    <Fact
      label={label}
      act={
        <>
          <CopyButton text={location.origin + path} what={`URL of ${what}`} />
          <CopyButton
            text={buildCurlCommand(location.origin, path)}
            what={`cURL of ${what}`}
            icon="code"
          />
        </>
      }
    >
      <code className="t-cut" title={path}>
        {name}
      </code>
    </Fact>
  );
}

/** The state in words, once there is one. The actions are in "…". */
function backupWords(state: BackupStashState | undefined, now: number): string {
  if (!state) return 'Not yet';
  if (state.state === 'error') return 'Failed';
  if (state.state === 'syncing') return 'Running';
  if (state.state === 'pending') return 'Pending';
  return state.last_synced_at ? agoText(state.last_synced_at, now) : 'Done';
}

function Backup({ stash: { id, backup_enabled: on } }: { stash: Stash }) {
  // The same key as in "…": what is done there shows here.
  const { data } = useLoad(`backup/${id}`, () => api.getBackupStatus(id));
  const now = useMinute();
  if (!data?.configured) return null;
  const state = data.states.find((it) => it.stash_id === id);
  return (
    <Fact label="Backup">
      <span title={state?.last_synced_at ? full(state.last_synced_at) : undefined}>
        {on ? backupWords(state, now) : 'Excluded'}
      </span>
      {state?.last_commit_sha && (
        <small className="sd-commit">
          {' '}
          <CommitLink repoFullName={data.repoFullName} sha={state.last_commit_sha} />
        </small>
      )}
      {on && state?.error && <small className="sd-error">{state.error}</small>}
    </Fact>
  );
}
