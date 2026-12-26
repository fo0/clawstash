import { useState, type KeyboardEvent } from 'react';
import { api } from '../../api';
import { useLoad } from '../app/useLoad';
import { count as written } from '../shared/count';
import { useMenu } from '../shared/menu-context';
import { MenuItem } from '../shared/Menu';

/** More are found by typing. */
const SHOWN = 100;
/** What the server takes. */
const MAX_LENGTH = 100;

/** Tags that hold what was typed, those that begin with it first. */
export function findTags<T extends { tag: string }>(tags: readonly T[], typed: string): T[] {
  const text = typed.trim().toLowerCase();
  const hits = tags.filter(({ tag }) => tag.toLowerCase().includes(text));
  const first = (it: T) => it.tag.toLowerCase().startsWith(text);
  return [...hits.filter(first), ...hits.filter((it) => !first(it))];
}

interface Props {
  onPick: (tag: string) => void;
  current?: string;
  /** Offers a tag nobody uses yet. */
  create?: boolean;
}

/** Part of a menu: a field and the tags it leaves. Enter takes the first one. */
export function TagItems({ onPick, current, create }: Props) {
  const close = useMenu();
  const { data } = useLoad('tags', () => api.getTags());
  const [typed, setTyped] = useState('');
  const hits = findTags(data ?? [], typed);
  const fresh = typed
    .trim()
    .toLowerCase()
    .replace(/[\s,]+/g, '-');
  const isNew = create && !!fresh && !!data && !data.some(({ tag }) => tag === fresh);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const tag = hits[0]?.tag ?? (isNew ? fresh : '');
    if (!tag || !typed.trim()) return;
    close();
    onPick(tag);
  };
  return (
    <>
      <div className="tb-find">
        <input
          className="t-in"
          type="text"
          placeholder="Find a tag"
          aria-label="Find a tag"
          autoComplete="off"
          maxLength={MAX_LENGTH}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
      {hits.slice(0, SHOWN).map(({ tag, count }) => (
        <MenuItem
          key={tag}
          hint={written(count)}
          title={tag}
          on={current === undefined ? undefined : tag === current}
          onSelect={() => onPick(tag)}
        >
          {tag}
        </MenuItem>
      ))}
      {isNew && (
        <MenuItem hint="new tag" onSelect={() => onPick(fresh)}>
          {fresh}
        </MenuItem>
      )}
      {hits.length > SHOWN && <p className="tb-rest">+{hits.length - SHOWN}</p>}
      {data && hits.length === 0 && !isNew && <p className="tb-rest">No such tag</p>}
    </>
  );
}
