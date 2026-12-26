import { useEffect, useId, useState } from 'react';
import { api } from '../../api';
import type { LinkKind, StashLink } from '../../types';
import { Icon } from '../shared/icons';
import { Link } from '../app/Link';
import { to } from '../app/route';
import { MAX_LINKS } from './form';
import './details-form.css';

const KINDS: Record<LinkKind, string> = {
  part_of: 'Part of',
  see: 'See',
  replaces: 'Replaces',
};
const WAIT_MS = 200;
const HITS = 8;

interface Props {
  links: readonly StashLink[];
  /** The stash itself, which cannot lead to itself. */
  self: string | undefined;
  onChange: (links: StashLink[]) => void;
}

/** What the stash belongs to, set by hand: the kind and the other stash. */
export function LinksField({ links, self, onChange }: Props) {
  const [kind, setKind] = useState<LinkKind>('part_of');
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ id: string; name: string }[]>([]);
  const [at, setAt] = useState(0);
  const list = useId();
  const words = text.trim();
  useEffect(() => {
    if (!words) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      api
        .searchStashes(words, { limit: HITS + 1 }, stop.signal)
        .then(({ stashes }) => {
          setFound(stashes.filter((it) => it.id !== self).slice(0, HITS));
          setAt(0);
        })
        .catch(() => {
          // Aborted, or no answer: the field stays as it is.
        });
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [words, self]);

  const add = (hit: { id: string; name: string } | undefined) => {
    if (!hit) return;
    // One link leads to a stash: another kind takes the place of the first.
    const others = links.filter((it) => it.to !== hit.id);
    onChange([...others, { to: hit.id, as: kind, name: hit.name || 'Untitled' }]);
    setText('');
    setFound([]);
  };
  const shown = words ? found : [];
  const full = links.length >= MAX_LINKS;
  return (
    <div className="ed-links">
      {links.map((link) => (
        <div key={`${link.as} ${link.to}`} className="ed-link">
          <small>{KINDS[link.as]}</small>
          <Link className="t-cut" dir="auto" to={to.stash(link.to)} title={link.name}>
            {link.name}
          </Link>
          <button
            type="button"
            className="t-ib"
            aria-label={`Remove link to ${link.name}`}
            title="Remove"
            onClick={() => onChange(links.filter((it) => it !== link))}
          >
            <Icon name="x" />
          </button>
        </div>
      ))}
      <div className="ed-link-add">
        <span className="t-pick">
          <select
            aria-label="Kind of link"
            value={kind}
            disabled={full}
            onChange={(event) => setKind(event.target.value as LinkKind)}
          >
            {Object.entries(KINDS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <Icon name="down" size={14} />
        </span>
        <input
          className="t-in"
          role="combobox"
          aria-label="Stash to link"
          aria-expanded={shown.length > 0}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={shown.length > 0 ? `${list}-${at}` : undefined}
          placeholder={full ? `At most ${MAX_LINKS} links` : 'Name of a stash'}
          autoComplete="off"
          value={text}
          disabled={full}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => setFound([])}
          onKeyDown={(event) => {
            const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (step && shown.length > 0) {
              event.preventDefault();
              setAt((at + step + shown.length) % shown.length);
            } else if (event.key === 'Enter') add(shown[at]);
            else if (event.key === 'Escape') setText('');
          }}
        />
        {shown.length > 0 && (
          <div id={list} role="listbox" aria-label="Stashes" className="ed-hits">
            {shown.map((hit, i) => (
              <button
                key={hit.id}
                id={`${list}-${i}`}
                type="button"
                role="option"
                aria-selected={i === at}
                tabIndex={-1}
                className={i === at ? 't-mi on' : 't-mi'}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => add(hit)}
              >
                <span className="t-cut" dir="auto">
                  {hit.name || 'Untitled'}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
