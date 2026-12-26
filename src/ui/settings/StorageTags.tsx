import { useState } from 'react';
import { api } from '../../api';
import type { TagInfo } from '../../types';
import { Link } from '../app/Link';
import { to } from '../app/route';
import { useLoad } from '../app/useLoad';
import { count } from '../shared/count';

const FIRST = 40;

/** Tags with their number; each opens the table with its stashes. */
export function Words({ tags }: { tags: readonly TagInfo[] }) {
  return (
    <ul className="se-words">
      {tags.map(({ tag, count: n }) => (
        <li key={tag}>
          <Link to={to.start({ view: 'table', tag })} dir="auto" title={`Stashes with ${tag}`}>
            {tag} <i>{count(n)}</i>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** All tags, the most used first; the field narrows them. */
export function StorageTags() {
  const { data } = useLoad('tags', () => api.getTags());
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  if (!data?.length) return null;
  const word = text.trim().toLowerCase();
  const found = data
    .filter(({ tag }) => tag.toLowerCase().includes(word))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  const shown = all ? found : found.slice(0, FIRST);
  return (
    <section className="se-look" aria-label="All tags">
      <div className="se-head">
        <h2>All tags</h2>
        <input
          className="t-in"
          type="search"
          aria-label="Search tags"
          placeholder="Search tags"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {found.length === 0 ? <p className="se-none">No such tag</p> : <Words tags={shown} />}
      {found.length > shown.length && (
        <button type="button" className="se-more" onClick={() => setAll(true)}>
          All {count(found.length)}
        </button>
      )}
    </section>
  );
}
