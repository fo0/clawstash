import { useState } from 'react';
import { Link } from '../app/Link';
import { to } from '../app/route';
import { ago, day, full, useMinute } from '../shared/when';
import { whatOf, whyOf, type Run } from './backupWords';
import { count } from '../shared/count';
import { RunButton } from './RunButton';
import { Missing } from './Tile';
import { useRuns, useStanding, useStatus } from './useBackup';

const FIRST = 14;

/** A commit at GitHub, short. */
export function Commit({ sha, repo }: { sha: string | null; repo?: string | null }) {
  if (!sha) return null;
  const short = sha.slice(0, 7);
  if (!repo) return <code>{short}</code>;
  return (
    <a
      className="t-mono"
      href={`https://github.com/${repo}/commit/${encodeURIComponent(sha)}`}
      target="_blank"
      rel="noopener noreferrer"
      title="Opens the commit at GitHub"
    >
      {short}
    </a>
  );
}

/** "3h", then "25 Dec, 23:26": several runs a day are usual. */
const whenOf = (at: string, now: number) =>
  now - Date.parse(at) < 24 * 3600_000 ? ago(at, now) : `${day(at, now)}, ${full(at).slice(-5)}`;

function Row({ run, now, repo }: { run: Run; now: number; repo?: string | null }) {
  const [open, setOpen] = useState(false);
  const { stashes, error } = run;
  const what = whatOf(run);
  return (
    <li>
      <div className={error ? 'se-run hot' : 'se-run'}>
        <span title={`${full(run.at)}, ${run.by}`}>{whenOf(run.at, now)}</span>
        {stashes.length ? (
          <button
            type="button"
            aria-expanded={open}
            title={error || undefined}
            onClick={() => setOpen(!open)}
          >
            {what}
          </button>
        ) : (
          <span title={error || undefined}>{error ? whyOf(error) : what}</span>
        )}
        <span className="se-s">{run.by}</span>
        <Commit sha={run.commit} repo={repo} />
      </div>
      {open && (
        <ul className="se-in-run">
          {stashes.map(({ id, name, removed, error: why }, i) => (
            <li key={`${id} ${i}`}>
              {removed ? (
                <s dir="auto" title={why || 'Removed'}>
                  {name}
                </s>
              ) : (
                <Link to={to.stash(id)} dir="auto">
                  {name}
                </Link>
              )}
              {why && <span className="se-s" title={why}>{` ${whyOf(why)}`}</span>}
            </li>
          ))}
          {run.count > stashes.length && <li>+{count(run.count - stashes.length)}</li>}
        </ul>
      )}
    </li>
  );
}

/** The last runs; one that wrote something opens to the stashes in it. */
export function BackupRuns() {
  const now = useMinute();
  const { loaded, runs } = useRuns();
  const { data: status } = useStatus();
  const failed = useStanding()?.failed;
  const [all, setAll] = useState(false);
  return (
    <section className="se-look" aria-label="Last runs">
      <div className="se-head">
        <h2>Last runs</h2>
        {/* Else it stands in the block above. */}
        {status?.configured && !failed && <RunButton />}
      </div>
      <Missing of={loaded} />
      {runs?.length === 0 && <p className="se-none">None yet</p>}
      {!!runs?.length && (
        <ul className="se-runs">
          {runs.slice(0, all ? undefined : FIRST).map((run) => (
            <Row key={run.id} run={run} now={now} repo={status?.repoFullName} />
          ))}
        </ul>
      )}
      {!all && runs && runs.length > FIRST && (
        <button type="button" className="se-more" onClick={() => setAll(true)}>
          All {count(runs.length)}
        </button>
      )}
    </section>
  );
}
