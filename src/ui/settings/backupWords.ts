import type {
  BackupLogEntry,
  BackupSettings,
  BackupStashState,
  BackupStatusResponse,
} from '../../types';
import type { Bar } from '../shared/Bars';
import { full } from '../shared/when';
import { count, some } from '../shared/count';

/** What the backup answers mean, without a browser. */

export const stashes = (n: number) => some(n, 'stash', 'stashes');

// === Runs ===

export interface Run {
  id: string;
  at: string;
  status: BackupLogEntry['status'];
  /** What started it. */
  by: string;
  commit: string | null;
  /** The error of a failed run. */
  error: string;
  /** How many it had to write or remove; the log can have fewer of them. */
  count: number;
  stashes: {
    id: string;
    name: string;
    removed: boolean;
    commit: string | null;
    /** Why it was not written; empty when it was. */
    error: string;
  }[];
}

const BY = { scheduled: 'by schedule', mutation: 'after a change', manual: 'by hand' };

/** "1 of 3 stashes failed. caddy: …": the others were written. */
const PARTLY = /^(\d+) of (\d+) stashes failed\. /;

/** What the entry of a run says; the log may have lost some of its stashes. */
const countOf = (message: string): number => {
  const partly = PARTLY.exec(message);
  if (partly) return Number(partly[2]);
  const [, synced, removed] = /^Synced (\d+) stash\(es\), removed (\d+)$/.exec(message) ?? [];
  return Number(synced ?? 0) + Number(removed ?? 0);
};

/**
 * The log has one entry per run and one per stash in it, newest first. Older
 * servers could lose the entry of the run itself: then those of its stashes
 * stand for it.
 */
export function runsOf(entries: readonly BackupLogEntry[]): Run[] {
  const parts = new Map<string, BackupLogEntry[]>();
  for (const entry of entries) {
    const of = parts.get(entry.run_id);
    if (of) of.push(entry);
    else parts.set(entry.run_id, [entry]);
  }
  return [...parts.values()]
    .map((of) => {
      const run = of.find(({ stash_id }) => stash_id === null) ?? of[0]!;
      const touched = of.flatMap(({ stash_id, stash_name, action, commit_sha, status, message }) =>
        stash_id === null
          ? []
          : {
              id: stash_id,
              name: stash_name || stash_id,
              removed: action === 'delete',
              commit: commit_sha,
              error: status === 'error' ? message : '',
            },
      );
      return {
        id: run.run_id,
        at: run.started_at,
        status: run.status,
        by: BY[run.trigger],
        commit: run.commit_sha,
        error: run.status === 'error' ? run.message : '',
        count: Math.max(touched.length, countOf(run.message)),
        stashes: touched,
      };
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** "3 stashes", "No changes", "Failed", "1 of 3 failed" when the others were written */
export function whatOf({ status, error, count: n }: Run): string {
  if (status !== 'error') return n ? stashes(n) : 'No changes';
  const failed = PARTLY.exec(error)?.[1];
  return failed ? `${count(Number(failed))} of ${count(n)} failed` : 'Failed';
}

/**
 * What GitHub said and which stash it is about, without the address that was
 * asked; the whole goes into a tooltip.
 */
export function whyOf(error: string): string {
  const [, about, code, words] =
    /^(?:(.*?)GitHub API )?.*?failed \((\d{3})\)(?:: (.+))?$/.exec(error) ?? [];
  return code ? `${about ?? ''}${words ?? 'GitHub refused'} (${code})` : error;
}

/** The last runs as bars, the newest on the right. */
export function runBars(runs: readonly Run[], most = 14): Bar[] {
  return runs
    .slice(0, most)
    .reverse()
    .map((run) => ({
      key: run.id,
      value: run.count,
      says: `${full(run.at)}: ${whatOf(run).toLowerCase()}`,
      bad: run.status === 'error',
    }));
}

// === How it stands ===

export interface Standing {
  /** Runs that failed in a row; 0 when the last one worked. */
  failed: number;
  done: number;
  text: string;
}

export function standing(status: BackupStatusResponse, all: number): Standing {
  const failed = status.health.consecutiveFailures;
  const done = status.states.filter(isDone).length;
  if (!status.configured) {
    return { failed: 0, done, text: status.repoFullName ? 'Not connected' : 'Not set up' };
  }
  const said =
    done >= all && all > 0
      ? `All ${count(all)} backed up`
      : `${count(done)} of ${count(all)} backed up`;
  return { failed, done, text: failed ? `${some(failed, 'run')} failed` : said };
}

const isDone = (it: BackupStashState) =>
  it.state === 'idle' && !it.pending_delete && !!it.last_synced_at;

/** "failed", "waits", "is removed"; empty when it is backed up. */
export function wordOf(it: BackupStashState): string {
  if (it.state === 'error') return 'failed';
  if (it.pending_delete) return 'waits to be removed';
  if (it.state === 'syncing') return 'runs';
  return isDone(it) ? '' : 'waits';
}

export const EVERY = [
  { value: '0', label: 'Never' },
  { value: '5', label: '5 min' },
  { value: '15', label: '15 min' },
  { value: '60', label: '1 h' },
  { value: '360', label: '6 h' },
  { value: '1440', label: '24 h' },
];

/** "every 24 h", "after each change", "only by hand" */
export function rhythm(it: Pick<BackupStatusResponse, 'enabled' | 'intervalMinutes'>): string {
  if (!it.enabled) return 'only by hand';
  const every = EVERY.find(({ value }) => value === String(it.intervalMinutes));
  return it.intervalMinutes && every ? `every ${every.label}` : 'after each change';
}

// === The form ===

/** The settings as the form has them: the repository is one text. */
export interface Draft {
  repo: string;
  branch: string;
  pathPrefix: string;
  enabled: boolean;
  intervalMinutes: number;
  deleteMode: BackupSettings['deleteMode'];
  commitAuthorName: string;
  commitAuthorEmail: string;
}

export function draftOf(it: BackupSettings): Draft {
  return {
    repo: [it.repoOwner, it.repoName].filter(Boolean).join('/'),
    branch: it.branch,
    pathPrefix: it.pathPrefix,
    enabled: it.enabled,
    intervalMinutes: it.intervalMinutes,
    deleteMode: it.deleteMode,
    commitAuthorName: it.commitAuthorName,
    commitAuthorEmail: it.commitAuthorEmail,
  };
}

/** Owner and name, `null` when it is not such a pair. */
export function pairOf(repo: string): { owner: string; name: string } | null {
  const [owner, name, ...more] = repo.trim().split('/');
  return owner && name && !more.length ? { owner, name } : null;
}

/** Why it cannot be saved yet. An empty repository can: it is chosen later. */
export function faultOf({ repo, commitAuthorName, commitAuthorEmail }: Draft): string {
  if (repo.trim() && !pairOf(repo)) return 'The repository has the form owner/name';
  if (!commitAuthorName.trim() || !commitAuthorEmail.trim()) return 'A commit needs an author';
  return '';
}

/** What is not in the form, such as the client ID, stays as the server has it. */
export function settingsOf({ repo, ...draft }: Draft, saved: BackupSettings): BackupSettings {
  const pair = pairOf(repo);
  return {
    ...saved,
    ...draft,
    repoOwner: pair?.owner ?? '',
    repoName: pair?.name ?? '',
    branch: draft.branch.trim() || 'main',
    pathPrefix: draft.pathPrefix.trim(),
    commitAuthorName: draft.commitAuthorName.trim(),
    commitAuthorEmail: draft.commitAuthorEmail.trim(),
  };
}
