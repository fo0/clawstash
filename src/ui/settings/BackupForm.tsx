import { useId, useRef, useState, type FormEvent, type HTMLAttributes } from 'react';
import { api } from '../../api';
import type {
  BackupBranchesResponse,
  BackupRepoInfo,
  BackupSettings,
  BackupSettingsResponse,
} from '../../types';
import { fail } from '../app/toast';
import { put, refresh } from '../app/useLoad';
import { useUnsaved } from '../app/useUnsaved';
import { Seg } from '../shared/Seg';
import { draftOf, EVERY, faultOf, pairOf, settingsOf, type Draft } from './backupWords';
import { cell, job, reason } from './cell';

/** What was changed and not saved; it waits here while the reader is elsewhere. */
const kept = cell<Partial<Draft>>({});

const GONE: { value: BackupSettings['deleteMode']; label: string; title: string }[] = [
  { value: 'remove', label: 'Delete the file', title: 'The history of the repository keeps it' },
  { value: 'keep', label: 'Keep the file', title: 'It stays in the repository' },
];
/** Names for a machine: a phone must not correct them. */
const EXACT: HTMLAttributes<HTMLInputElement> & { autoCorrect: string } = {
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
};

/** What was typed while the answer was on its way is newer than what was sent. */
const withoutSent = (now: Partial<Draft>, sent: Partial<Draft>): Partial<Draft> =>
  Object.fromEntries(
    Object.entries(now).filter(([name, value]) => value !== sent[name as keyof Draft]),
  );

const saving = job(async (settings: BackupSettings, sent: Partial<Draft>) => {
  try {
    const saved = await api.saveBackupSettings(settings);
    kept.set(withoutSent(kept.get(), sent));
    put('backup', saved);
    refresh('backup/');
  } catch (error) {
    fail(`Backup settings not saved. ${reason(error)}`, error);
  }
});

interface Answer {
  repo: string;
  data?: BackupBranchesResponse;
  error?: string;
}

/** What GitHub says about a repository: whether it is there and can be written. */
function useTest(repo: string) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const latest = useRef('');
  const ask = async (asked: string) => {
    const pair = pairOf(asked);
    if (!pair) return;
    latest.current = asked;
    setAnswer({ repo: asked });
    const next = await api.listBackupBranches(pair.owner, pair.name).then(
      (data): Answer => ({ repo: asked, data }),
      (error: unknown): Answer => ({ repo: asked, error: reason(error) }),
    );
    if (latest.current === asked) setAnswer(next);
  };
  const { data, error } = answer?.repo === repo ? answer : {};
  const asked = answer?.repo === repo;
  return {
    ask,
    asked,
    busy: asked && !data && !error,
    branches: data?.branches ?? [],
    bad: !!error || data?.canPush === false,
    said: !asked
      ? ''
      : error
        ? `Not reached. ${error}`
        : !data
          ? 'Asking GitHub'
          : data.canPush
            ? 'Found, can be written'
            : 'Found, but this account cannot write to it',
  };
}

/** Where, when and how; staged, with one Save. */
export function BackupForm({ response }: { response: BackupSettingsResponse }) {
  const { settings: saved, tokenSet } = response;
  const edits = kept.use();
  const busy = saving.useBusy();
  const id = useId();
  const before = draftOf(saved);
  const draft: Draft = { ...before, ...edits };
  const dirty = JSON.stringify(draft) !== JSON.stringify(before);
  const fault = faultOf(draft);
  const [repos, setRepos] = useState<BackupRepoInfo[] | null>(null);
  const test = useTest(draft.repo.trim());
  // The edits are in the module anyway; this one says so and offers the way back.
  useUnsaved(dirty, () => {});

  const change = (next: Partial<Draft>) => kept.set({ ...kept.get(), ...next });
  const setRepo = (repo: string) => {
    const known = repos?.find(({ fullName }) => fullName === repo);
    change({ repo, ...(known && { branch: known.defaultBranch }) });
    if (known) void test.ask(repo);
  };
  // Both only help with typing: without an answer the fields work as well.
  const loadRepos = () => {
    if (!tokenSet || repos) return;
    setRepos([]);
    api.listBackupRepos().then(
      (it) => setRepos(it.repos),
      () => setRepos(null),
    );
  };
  const loadBranches = () => {
    if (tokenSet && !test.asked) void test.ask(draft.repo.trim());
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (dirty && !fault) void saving.start(settingsOf(draft, saved), edits);
  };
  const text = (name: 'branch' | 'pathPrefix' | 'commitAuthorName' | 'commitAuthorEmail') => ({
    className: 't-in',
    value: draft[name],
    onChange: (event: { target: HTMLInputElement }) => change({ [name]: event.target.value }),
  });
  const newBranch =
    test.branches.length > 0 && !test.branches.includes(draft.branch.trim() || 'main');

  return (
    <form className="se-form" aria-label="Backup" onSubmit={submit}>
      <div className="se-row">
        <span>
          <label htmlFor={`${id}-repo`}>Repository</label>
        </span>
        <span className="se-with">
          <input
            {...EXACT}
            id={`${id}-repo`}
            className="t-in"
            placeholder="owner/name"
            list={`${id}-repos`}
            autoComplete="off"
            aria-describedby={`${id}-said`}
            value={draft.repo}
            onFocus={loadRepos}
            onChange={(event) => setRepo(event.target.value)}
          />
          <button
            type="button"
            className="t-btn"
            title="Asks GitHub for the repository and its branches, writes nothing"
            disabled={!tokenSet || !pairOf(draft.repo) || test.busy}
            onClick={() => void test.ask(draft.repo.trim())}
          >
            Test
          </button>
        </span>
        <datalist id={`${id}-repos`}>
          {repos?.map(({ fullName }) => (
            <option key={fullName} value={fullName} />
          ))}
        </datalist>
      </div>
      <p id={`${id}-said`} className={test.bad ? 'se-hint hot' : 'se-hint'} role="status">
        {test.said}
      </p>
      <label title="Created by the first run when it is new">
        <span>Branch</span>
        <input
          {...EXACT}
          {...text('branch')}
          placeholder="main"
          list={`${id}-branches`}
          onFocus={loadBranches}
        />
      </label>
      <datalist id={`${id}-branches`}>
        {test.branches.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {newBranch && <p className="se-hint">New, the first run creates it</p>}
      <label title="In the repository">
        <span>Folder</span>
        <input {...EXACT} {...text('pathPrefix')} placeholder="stashes" />
      </label>
      <div className="se-row" title="About 10 seconds after each change, and on the schedule">
        <span>Automatic</span>
        <Seg
          label="Automatic"
          value={draft.enabled ? 'on' : 'off'}
          options={[
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' },
          ]}
          onChange={(value) => change({ enabled: value === 'on' })}
        />
      </div>
      {draft.enabled && (
        <div className="se-row" title="Beside the run after each change">
          <span>Also every</span>
          <Seg
            label="Also every"
            value={String(draft.intervalMinutes)}
            options={EVERY}
            onChange={(value) => change({ intervalMinutes: Number(value) })}
          />
        </div>
      )}
      <div className="se-row">
        <span>When deleted here</span>
        <Seg
          label="When deleted here"
          value={draft.deleteMode}
          options={GONE}
          onChange={(deleteMode) => change({ deleteMode })}
        />
      </div>
      <label>
        <span>Commits as</span>
        <input {...text('commitAuthorName')} autoComplete="name" />
      </label>
      <label>
        <span>Mail</span>
        <input {...EXACT} {...text('commitAuthorEmail')} inputMode="email" autoComplete="email" />
      </label>
      {dirty && (
        <div className="t-foot">
          {fault && <span className="se-fault">{fault}</span>}
          <button type="button" className="t-btn" onClick={() => kept.set({})}>
            Cancel
          </button>
          <button type="submit" className="t-btn main" disabled={!!fault || busy}>
            Save
          </button>
        </div>
      )}
    </form>
  );
}
