import { memo, type MouseEvent } from 'react';
import type { SearchHit } from '../../types';
import { Link } from '../app/Link';
import { to } from '../app/useRoute';
import { count as written, some } from '../shared/count';
import { splitName } from '../stash/name';
import { Marked } from './Marked';
import { plain, reach } from './passage';
import type { Spot } from './spots';

export const hitKey = (id: string) => `hit ${id}`;

/** The first one that is there says where the word was found. */
const SAYS = ['description', 'file_content', 'tags', 'filenames', 'name'];

/** One line of context: the best place, else what else matched. */
function saysOf({ places, snippets, state, description }: SearchHit, words: string): string {
  const best = places?.[0];
  if (best) return reach(plain(best.text, best.file), words);
  const from = SAYS.find((name) => snippets?.[name]);
  if (from) return reach(plain(snippets![from]!.replaceAll('**', ''), '.md'), words);
  return state || description;
}

export interface RowProps {
  on: boolean;
  /** The one row Tab stops at. */
  stop: boolean;
  onClick: (event: MouseEvent, key: string) => void;
}
interface Props extends RowProps {
  hit: SearchHit;
  words: string;
  /** Where it opens. Undefined: at its best place. */
  spot: Spot | undefined;
  /** How many places it has, once that is known. */
  count: number | undefined;
}

export const HitRow = memo(function HitRow({ hit, words, spot, count, on, stop, onClick }: Props) {
  const { id, name, sign, files, places = [], archived, ended } = hit;
  const parts = splitName(name || files[0]?.filename || 'Untitled');
  const lead = (name && sign) || parts.lead;
  // The other half of the name, whichever the short one was taken from.
  const rest = parts.rest.includes(lead) ? parts.lead : parts.rest;
  const at = spot ?? places[0];
  const key = hitKey(id);
  // Three is the most the search tells; there may be more.
  const n = count ?? (places.length < 3 ? places.length : '3+');
  return (
    <Link
      data-key={key}
      to={to.stash(id, { file: at?.file, line: at?.line })}
      hit
      className={`sr-row ${on ? 'on' : ''} ${ended || archived ? 'off' : ''}`}
      aria-current={on || undefined}
      tabIndex={stop ? 0 : -1}
      title={name}
      onClick={(event) => onClick(event, key)}
    >
      <span className="sr-name t-cut">
        <b dir="auto">{lead}</b>
        {rest && rest !== lead && (
          <>
            {' '}
            <span dir="auto">
              <Marked text={rest} words={words} />
            </span>
          </>
        )}
      </span>
      <span className="sr-line t-cut" dir="auto">
        {archived && <em>Archived</em>}
        {archived && ' '}
        <Marked text={saysOf(hit, words)} words={words} />
      </span>
      {n !== 0 && (
        <span className="sr-n" title={n === '3+' ? '3+ places' : some(n, 'place')}>
          {n === '3+' ? n : written(n)}
        </span>
      )}
    </Link>
  );
});
