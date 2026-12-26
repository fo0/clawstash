import { useState } from 'react';
import { Link } from '../app/Link';
import { to } from '../app/route';
import { count } from '../shared/count';
import { ago, full, useMinute } from '../shared/when';
import { wordOf } from './backupWords';
import { Commit } from './BackupRuns';
import { useStatus } from './useBackup';

/** Stash by stash: what is not backed up at once, the others on demand. */
export function BackupStashes() {
  const now = useMinute();
  const { data: status } = useStatus();
  const [all, setAll] = useState(false);
  if (!status?.states.length) return null;
  const rows = status.states.map((it) => ({ it, word: wordOf(it) }));
  const open = rows.filter(({ word }) => word);
  const shown = all ? [...open, ...rows.filter(({ word }) => !word)] : open;
  return (
    <section className="se-look" aria-label="Stashes in the backup">
      <div className="se-head">
        <h2>{open.length ? `${count(open.length)} not backed up` : 'Stashes'}</h2>
        {open.length < rows.length && (
          <button type="button" className="t-btn" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show less' : `Show all ${count(rows.length)}`}
          </button>
        )}
      </div>
      {shown.length > 0 && (
        <ul className="se-runs">
          {shown.map(({ it, word }) => (
            <li key={it.stash_id} className={it.error ? 'se-run hot' : 'se-run'}>
              <span title={it.last_synced_at ? full(it.last_synced_at) : undefined}>
                {it.last_synced_at ? ago(it.last_synced_at, now) : 'never'}
              </span>
              {it.pending_delete ? (
                <span dir="auto">{it.stash_name}</span>
              ) : (
                <Link to={to.stash(it.stash_id)} dir="auto">
                  {it.stash_name || it.stash_id}
                </Link>
              )}
              <span className="se-s" title={it.error ?? undefined}>
                {word}
              </span>
              <Commit sha={it.last_commit_sha} repo={status.repoFullName} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
