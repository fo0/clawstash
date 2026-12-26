import { api } from '../../api';
import type { Stats } from '../../types';
import { formatBytes } from '../../utils/format';
import { to } from '../app/route';
import { Link } from '../app/Link';
import { useApp } from '../app/store';
import { fail, say } from '../app/toast';
import { refresh, useLoad } from '../app/useLoad';
import { Sure } from '../shared/Sure';
import { each } from '../table/many';
import { job } from './cell';
import { copy } from '../shared/copy';
import { count, some } from '../shared/count';
import { type PageProps } from './names';
import { statePrompt, tagsPrompt } from './prompts';
import { Ranks } from './Ranks';
import { StorageImport } from './StorageImport';
import { StorageTags, Words } from './StorageTags';
import { bareName, languages } from './storageWords';
import { Figure, Missing, Tile } from './Tile';

const useStats = () => useLoad('stats', () => api.getStats());

export function StorageLine() {
  const { data } = useStats();
  return data
    ? `${some(data.totalStashes, 'stash', 'stashes')}, ${formatBytes(data.totalBytes)}`
    : null;
}

// === What could be tidied ===

type Ended = NonNullable<Stats['named_ended']>;

const setArchived = job(async (stashes: Ended, on: boolean) => {
  const word = on ? 'archived' : 'unarchived';
  const {
    done,
    failed,
    reason: why,
    errors,
  } = await each(stashes, ({ id }) => api.archiveStash(id, on));
  if (failed.length)
    fail(`${count(failed.length)} of ${count(stashes.length)} not ${word}. ${why}`, errors);
  if (done.length) {
    const undo = () =>
      void setArchived.start(
        stashes.filter(({ id }) => done.includes(id)),
        false,
      );
    say(
      `${on ? 'Archived' : 'Unarchived'} ${some(done.length, 'stash', 'stashes')}`,
      on ? { undo } : {},
    );
  }
  // The map, the table and every count know them.
  refresh();
});

/** A line with something to do about it: "43 of 89 say how they stand". */
function StateTodo({ stats }: { stats: Stats }) {
  const { with_state: told, totalStashes: all } = stats;
  if (told === undefined || !all) return null;
  return (
    <div className="se-todo">
      <p>
        <b>{count(told)}</b> of {count(all)} say how they stand
      </p>
      <button
        type="button"
        className="t-btn"
        title="With it an agent writes one sentence for each of the main stashes that has none"
        aria-label="Copy prompt for agent: write how the main stashes stand"
        onClick={() => copy(statePrompt(location.origin), 'prompt')}
      >
        Copy prompt for agent
      </button>
    </div>
  );
}

function TagsTodo({ stats, all }: { stats: Stats; all?: number }) {
  const groups = stats.similar_tags;
  if (!groups || all === undefined) return null;
  return (
    <div className="se-todo">
      <p>
        <b>{count(all)}</b> {all === 1 ? 'tag' : 'tags'}
        {groups.length > 0 &&
          `, ${some(groups.length, 'group')} ${groups.length === 1 ? 'looks' : 'look'} alike`}
      </p>
      {groups.length > 0 && (
        <button
          type="button"
          className="t-btn"
          title="With it an agent proposes which tags to join and asks before it changes any"
          aria-label="Copy prompt for agent: join tags that look alike"
          onClick={() => copy(tagsPrompt(location.origin, groups), 'prompt')}
        >
          Copy prompt for agent
        </button>
      )}
    </div>
  );
}

function EndedTodo({ stats }: { stats: Stats }) {
  const { admin } = useApp();
  const busy = setArchived.useBusy();
  const ended = stats.named_ended;
  if (!ended?.length) return null;
  const n = ended.length;
  return (
    <div className="se-todo">
      <p title="The name says that it is over, such as [archived], but it is not in the archive">
        <b>{count(n)}</b> {n === 1 ? 'is' : 'are'} named as ended
      </p>
      {admin && (
        <Sure
          title={ended.map(({ name }) => name).join('\n')}
          asking={`Archive ${n}?`}
          disabled={busy}
          onSure={() => void setArchived.start(ended, true)}
        >
          {busy ? 'Archiving' : `Archive ${n}`}
        </Sure>
      )}
    </div>
  );
}

const useTags = () => useLoad('tags', () => api.getTags());

export function StorageTile() {
  const stats = useStats();
  const tags = useTags().data;
  const { data } = stats;
  const parts = data && languages(data, 4);
  return (
    <Tile area="storage">
      <Missing of={stats} />
      {data && parts && (
        <>
          <div className="se-figs">
            <Figure value={count(data.totalStashes)}>
              {data.totalStashes === 1 ? 'stash' : 'stashes'}
            </Figure>
            <Figure value={count(data.totalFiles)}>
              {data.totalFiles === 1 ? 'file' : 'files'}
            </Figure>
            <Figure value={formatBytes(data.totalBytes)}>in all</Figure>
          </div>
          {parts.length > 0 && (
            <div>
              <div className="se-parts" aria-hidden="true">
                {parts.map(({ key, name, value }) => (
                  <i
                    key={key}
                    style={{ flexGrow: value }}
                    title={`${name}: ${some(value, 'file')}`}
                  />
                ))}
              </div>
              <ul className="se-legend" aria-label="Files by language">
                {parts.map(({ key, name, value }) => (
                  <li key={key}>
                    <i aria-hidden="true" />
                    {name} <b>{count(value)}</b>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="se-foot">
            <StateTodo stats={data} />
            <TagsTodo stats={data} all={tags?.length} />
            {!!data.similar_tags?.length && (
              <p className="se-alike">
                {data.similar_tags.slice(0, 8).map((group) => (
                  <span key={group[0]!.tag}>
                    {group.map(({ tag, count: n }) => (
                      <span key={tag}>
                        {tag} <i>{n}</i>
                      </span>
                    ))}
                  </span>
                ))}
              </p>
            )}
            <EndedTodo stats={data} />
          </div>
        </>
      )}
    </Tile>
  );
}

// === The open area ===

export function StoragePage(_: PageProps) {
  const { admin } = useApp();
  const stats = useStats();
  const tags = useTags();
  const { data } = stats;
  return (
    <>
      <Missing of={stats} />
      {data && (
        <div className="se-two">
          <div className="se-stack">
            <section className="se-look" aria-label="Files by language">
              <h2>{some(data.totalFiles, 'file')} by language</h2>
              <Ranks label="Files by language" ranks={languages(data)} />
            </section>
            {admin && (
              <section className="se-look" aria-label="Export and import">
                <h2>Export and import</h2>
                <StorageImport stats={data} />
              </section>
            )}
          </div>
          <div className="se-look">
            <StateTodo stats={data} />
            <TagsTodo stats={data} all={tags.data?.length} />
            {data.similar_tags?.map((group) => (
              <Words key={group[0]!.tag} tags={group} />
            ))}
            <EndedTodo stats={data} />
            {!!data.named_ended?.length && (
              <ul className="se-words">
                {data.named_ended.map(({ id, name }) => (
                  <li key={id}>
                    <Link to={to.stash(id)} dir="auto" title={name}>
                      {bareName(name)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <StorageTags />
          </div>
        </div>
      )}
    </>
  );
}
