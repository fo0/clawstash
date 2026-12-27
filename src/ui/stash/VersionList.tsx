import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import type { StashVersionListItem } from '../../types';
import { isModifiedClick } from '../../utils/link-click';
import { getHere } from '../app/nav';
import { format, type StashRoute } from '../app/route';
import { full } from '../shared/when';
import { changeWords, moment, writerOf } from './useVersions';

interface Props {
  list: readonly StashVersionListItem[];
  complete: boolean;
  /** The chosen version; 0 on the phone while the list is all there is. */
  at: number;
  /** Where the focus goes when a version was closed; 0 = nowhere. */
  back: number;
  hrefOf: (version: number) => StashRoute;
  onOpen: (version: number) => void;
  /** An arrow chooses at once: the version stands beside the list. */
  beside: boolean;
  onMore: () => void;
}

/** This close to its end the list asks for more. */
const NEAR = 600;

export function VersionList(props: Props) {
  const { list, complete, at, back, hrefOf, onOpen, beside, onMore } = props;
  const box = useRef<HTMLElement>(null);
  const rows = () => [...(box.current?.querySelectorAll<HTMLElement>('.sv-row') ?? [])];
  const stop = list.some((it) => it.version === at) ? at : back || list[0]?.version;

  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    const row = box.current?.querySelector<HTMLElement>(`[data-version="${back || at}"]`);
    if (back) row?.focus();
    // After Back the shell scrolls.
    else if (getHere().how !== 'back') row?.scrollIntoView({ block: 'nearest' });
  }, [at, back]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const all = rows();
    const now = all.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: now + 1,
      ArrowUp: now - 1,
      PageDown: Math.min(now + 10, all.length - 1),
      PageUp: Math.max(now - 10, 0),
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (to === undefined || now === -1) return;
    event.preventDefault();
    if (to >= all.length - 1) onMore();
    const row = all[to];
    if (!row) return;
    row.focus();
    if (beside) onOpen(Number(row.dataset.version));
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- arrows move between its links
    <nav
      ref={box}
      className="sv-list t-scroll"
      data-scroll="versions"
      aria-label="Versions"
      onKeyDown={onKeyDown}
      onScroll={({ currentTarget: it }) => {
        if (it.scrollHeight - it.scrollTop - it.clientHeight < NEAR) onMore();
      }}
    >
      <ol>
        {list.map((item, i) => {
          const { version, started_at: start } = item;
          const words = changeWords(item, list[i + 1]);
          return (
            <li key={version}>
              <a
                href={format(hrefOf(version))}
                className={version === at ? 'sv-row on' : 'sv-row'}
                data-key={`v${version}`}
                data-version={version}
                tabIndex={version === stop ? 0 : -1}
                aria-current={version === at || undefined}
                title={[start && full(start), item.name, ...words].filter(Boolean).join('\n')}
                onClick={(event: MouseEvent) => {
                  if (isModifiedClick(event)) return;
                  event.preventDefault();
                  onOpen(version);
                }}
              >
                <b>v{version}</b>
                <span className="sv-when">{start ? moment(start) : ''}</span>
                <span className="sv-words t-cut">{words[0]}</span>
                <span className="sv-by t-cut">{writerOf(item)}</span>
              </a>
            </li>
          );
        })}
      </ol>
      {complete && (list.at(-1)?.version ?? 1) > 1 && (
        <p className="sv-end">Older versions are no longer kept</p>
      )}
    </nav>
  );
}
