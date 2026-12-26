import dynamic from 'next/dynamic';
import { useMemo } from 'react';
import { api } from '../../api';
import type { Stash } from '../../types';
import { Link } from '../app/Link';
import { useApp } from '../app/store';
import { useLoad } from '../app/useLoad';
import { to } from '../app/useRoute';
import { kindOf, languageOf } from '../content/kind';
import { Dot } from '../shared/Dot';
import { Icon } from '../shared/icons';
import { ago, full } from '../shared/when';
import { inOrder } from '../stash/Band';
import { CopyMenu } from '../stash/CopyMenu';
import { splitName } from '../stash/name';
import { titleOf } from '../stash/useStash';
import { ReaderFiles } from './ReaderFiles';
import type { Spot } from './places';
import { useAim } from './useAim';
import type { Reading } from './useReading';
import { wordsOf } from './words';
import './reader.css';

const Content = dynamic(() => import('../content/Content').then((it) => it.Content), {
  ssr: false,
});

const TIES = 5;

interface Props {
  reading: Reading;
  /** Another one is on its way. */
  late: boolean;
  now: number;
  onSpot: (spot: Spot) => void;
  onOpen: () => void;
  /** How far the text was scrolled when it was left, and where to keep that. */
  start: number;
  onScroll: (top: number) => void;
}

/** The chosen stash at the found place, beside the list. */
export function Reader({ reading, late, now, onSpot, onOpen, start, onScroll }: Props) {
  const { stash, words, spot, places } = reading;
  const file = stash.files.find(({ filename }) => filename === spot.file) ?? stash.files[0];
  // Drawn HTML and diagrams have no lines to go to.
  const drawn = !!file && /^(?:html|mermaid)$/.test(kindOf(file, languageOf(file)));
  const mode = drawn && spot.line > 0 ? 'source' : 'page';
  const box = useAim(`${stash.id} ${spot.file} ${words}`, spot.line, start);
  const marks = useMemo(
    () => ({
      words: wordsOf(words).join(' '),
      lines: spot.line > 0 ? [{ from: spot.line, to: spot.line }] : [],
    }),
    [words, spot.line],
  );

  return (
    <section className="sr-reader" aria-label={titleOf(stash)} aria-busy={late}>
      <ReaderHead stash={stash} spot={spot} now={now} onOpen={onOpen} />
      <ReaderFiles stash={stash} spot={spot} places={places} onSpot={onSpot} />
      <div className="sr-body">
        <div
          className="sr-view t-scroll"
          ref={box}
          tabIndex={-1}
          onScroll={(event) => onScroll(event.currentTarget.scrollTop)}
        >
          {/* Grows with the content, which comes later than the box. */}
          <div>{file && <Content file={file} mode={mode} wrap numbers marks={marks} />}</div>
        </div>
        <Ties id={stash.id} />
      </div>
    </section>
  );
}

type HeadProps = { stash: Stash; spot: Spot } & Pick<Props, 'now' | 'onOpen'>;

function ReaderHead({ stash, spot, now, onOpen }: HeadProps) {
  const { favorites, toggleFavorite } = useApp();
  const related = useRelated(stash.id);
  const { id, version, updated_at: updated } = stash;
  const title = titleOf(stash);
  const { lead, rest } = splitName(title);
  const starred = favorites.has(id);
  const changed = related?.changed;
  const file = stash.files.find(({ filename }) => filename === spot.file) ?? stash.files[0];
  const open = to.stash(id, spot);
  const tab = (name: typeof open.tab, text: string, more?: React.ReactNode) => (
    <Link
      to={{ ...open, tab: name }}
      data-key={`tab ${name}`}
      hit
      className={name === 'page' ? 'sr-tab on' : 'sr-tab'}
      onClick={onOpen}
    >
      {text}
      {more}
    </Link>
  );
  return (
    <div className="sr-top">
      <div className="sr-head">
        <Link to={open} data-key="open" hit className="sr-title" title={title} onClick={onOpen}>
          <b>{lead}</b>
          {rest && <span>{rest}</span>}
        </Link>
        <span className="sr-age" title={full(updated)}>
          v{version} · {ago(updated, now)}
        </span>
        <button
          type="button"
          className={starred ? 't-ib on' : 't-ib'}
          aria-label="Favorite"
          aria-pressed={starred}
          title={starred ? 'Remove from favorites' : 'Add to favorites'}
          onClick={() => toggleFavorite(id)}
        >
          <Icon name={starred ? 'star-on' : 'star'} size={17} />
        </button>
        <CopyMenu stash={stash} file={file} />
        <Link
          to={open}
          data-key="open wide"
          hit
          className="t-ib"
          aria-label="Open"
          title="Open (Enter)"
          onClick={onOpen}
        >
          <Icon name="max" size={16} />
        </Link>
      </div>
      <nav className="sr-tabs" aria-label="Stash">
        {tab('page', 'Page')}
        {tab('source', 'Source')}
        {tab(
          'changes',
          'Changes',
          changed && <Dot label={changed.kind === 'new' ? 'New' : 'Changed'} />,
        )}
        {tab('versions', 'Versions', <small>{version}</small>)}
        {tab('details', 'Details')}
      </nav>
    </div>
  );
}

const useRelated = (id: string) => useLoad(`stash/${id}/related`, () => api.getRelated(id)).data;

function Ties({ id }: { id: string }) {
  const context = useRelated(id);
  const ties = context ? inOrder(context).slice(0, TIES) : [];
  if (ties.length === 0) return null;
  return (
    <nav className="sr-ties t-scroll" aria-label="Belongs together">
      <span aria-hidden="true">Belongs together</span>
      {ties.map((tie) => (
        <Link
          key={tie.id}
          to={to.stash(tie.id)}
          data-key={`tie ${tie.id}`}
          hit
          title={tie.name}
          className={tie.ended ? 'sr-tie off' : 'sr-tie'}
        >
          <b>{tie.sign || tie.name}</b>
          <small>{tie.id === context?.belongs?.id ? context.belongs.why : tie.why}</small>
        </Link>
      ))}
    </nav>
  );
}
