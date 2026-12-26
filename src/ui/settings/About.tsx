import { useState } from 'react';
import { api } from '../../api';
import type { VersionResponse } from '../../types';
import { Help } from '../app/Help';
import { Link } from '../app/Link';
import { to } from '../app/route';
import { useApp } from '../app/store';
import { useLoad } from '../app/useLoad';
import { day, full, useMinute } from '../shared/when';
import { CopyField, Missing, Tile } from './Tile';

/** The day of a build, with the time when the one beside it is of the same day. */
export const dayBeside = (iso: string, other: string | null | undefined, now: number) =>
  other && day(iso) === day(other)
    ? `${day(iso, now)}, ${full(iso).split(', ')[1]}`
    : day(iso, now);

const NEWS = 5;
/** The same key as in the top bar. */
const useVersion = () => useLoad('version', () => api.getBuildVersion());

/** What came with the newest version, at most five lines. */
export const newsOf = ({ latest }: VersionResponse): string[] =>
  (latest?.commit_message ?? '')
    .split('\n')
    .map((line) => line.replace(/^\s*[*-]\s+/, '').trim())
    .filter(Boolean)
    .slice(0, NEWS);

/** The first command in the instructions, which are written for agents. */
export const commandOf = ({ upgrade }: VersionResponse): string =>
  /`([^`]+)`/.exec(upgrade?.instructions ?? '')?.[1] ?? '';

export function AboutLine() {
  const { data } = useVersion();
  const now = useMinute();
  if (!data) return null;
  const { current, latest, update_available: old } = data;
  if (old) return latest?.commit_date ? `Update from ${day(latest.commit_date, now)}` : 'Update';
  // Without an answer from GitHub nobody knows whether there is a newer one.
  if (latest?.commit_sha) return 'Up to date';
  return current?.version ?? 'Version unknown';
}

export function AboutTile() {
  const version = useVersion();
  const now = useMinute();
  const { current, latest, update_available: old } = version.data ?? {};
  const newest = old ? latest?.commit_date : null;
  return (
    <Tile area="about">
      <Missing of={version} />
      {version.data && (
        <dl className="se-facts">
          <div>
            <dt>Running</dt>
            <dd title={current?.version}>
              {current ? dayBeside(current.build_date, newest, now) : 'Unknown'}
            </dd>
          </div>
          {newest ? (
            <div>
              <dt>Latest</dt>
              <dd title={full(newest)}>{dayBeside(newest, current?.build_date, now)}</dd>
            </div>
          ) : (
            latest?.commit_sha && (
              <div>
                <dt>Latest</dt>
                <dd>This one</dd>
              </div>
            )
          )}
        </dl>
      )}
      {old && (
        <div className="se-acts se-foot">
          <Link to={to.settings('about')} data-key="update" className="t-btn">
            Update
          </Link>
        </div>
      )}
    </Tile>
  );
}

export function AboutPage() {
  const version = useVersion();
  const { signOut } = useApp();
  const [keys, setKeys] = useState(false);
  const { data } = version;
  const { current, latest, upgrade, update_available: old } = data ?? {};
  const news = data && old ? newsOf(data) : [];
  const command = data && old ? commandOf(data) : '';
  return (
    <div className="se-stack">
      <Missing of={version} />
      {data && (
        <dl className="se-facts se-wide">
          <div>
            <dt>Running</dt>
            <dd title={current ? full(current.build_date) : undefined}>
              {current?.version ?? 'Unknown'}
            </dd>
          </div>
          {current && (
            <div>
              <dt>Build</dt>
              <dd title={current.branch}>{current.commit_sha || 'Unknown'}</dd>
            </div>
          )}
          <div>
            <dt>Latest</dt>
            <dd title={latest?.commit_date ? full(latest.commit_date) : undefined}>
              {!latest?.commit_sha ? (
                <span title="GitHub did not answer">Unknown</span>
              ) : old ? (
                `${latest.commit_sha}, ${latest.commit_date ? day(latest.commit_date) : ''}`
              ) : (
                'This one'
              )}
            </dd>
          </div>
        </dl>
      )}
      {news.length > 0 && (
        <>
          <h2>New since then</h2>
          <ul className="se-news">
            {news.map((line, at) => (
              <li key={at}>{line}</li>
            ))}
          </ul>
        </>
      )}
      {command && (
        <>
          <h2>Update</h2>
          <CopyField text={command} what="command" />
        </>
      )}
      <div className="se-acts">
        {data && (
          <a className="t-btn" href={data.github_url} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
        )}
        {upgrade && (
          <a
            className="t-btn"
            href={upgrade.compare_url ?? upgrade.changelog_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            All changes
          </a>
        )}
        <button type="button" className="t-btn" onClick={() => setKeys(true)}>
          Keys
        </button>
        {signOut && (
          <button type="button" className="t-btn" onClick={() => void signOut()}>
            Sign out
          </button>
        )}
      </div>
      {keys && <Help onClose={() => setKeys(false)} />}
    </div>
  );
}
