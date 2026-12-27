import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type { StashContext } from '../../knowledge-types';
import type { Stash } from '../../types';
import { isModifiedClick } from '../../utils/link-click';
import { fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';
import { format, type StashRoute, type Tab } from '../app/route';
import { useApp } from '../app/store';
import { Dot } from '../shared/Dot';
import { count } from '../shared/count';
import { Icon } from '../shared/icons';
import { Menu, MenuItem } from '../shared/Menu';
import { Seg } from '../shared/Seg';
import { useSize } from '../shared/useSize';
import { pageView, type PageView } from './useStash';

/** The tabs that show one file at a time or start with one. */
export const OF_FILES: readonly Tab[] = ['page', 'source', 'changes'];

const VIEWS: { value: PageView; label: string; title: string }[] = [
  { value: 'single', label: 'Single', title: 'One column that scrolls' },
  { value: 'split', label: 'Split', title: 'Two columns, pages turn sideways' },
  { value: 'auto', label: 'Auto', title: 'As many columns as fit the window and the text' },
];

interface Props {
  stash: Stash;
  context: StashContext | null;
  route: StashRoute;
  /** Names of the files the reader has in front, the first one first. */
  shown: readonly string[];
  /** The files stand beside the text already (`FileList.tsx`). */
  listed: boolean;
  /** Address of a tab: the file in front goes along. */
  hrefOf: (tab: Tab) => StashRoute;
  onTab: (tab: Tab) => void;
  onFile: (name: string) => void;
}

/** What there is of a stash, and right of it its files where they have no list; at the end how the page is shown. No entry in the history: Back leaves the stash. */
export function Tabs(props: Props) {
  const { stash, context, route, shown, listed, hrefOf, onTab, onFile } = props;
  const { width } = useApp();
  const view = pageView.use();
  const ties = context?.total ?? 0;
  const building = context?.ready === false;
  const several = stash.files.length > 1;
  const tab = (name: Tab, children: ReactNode, more = '') => (
    <a
      href={format(hrefOf(name))}
      className={`sp-tab ${more} ${route.tab === name ? 'on' : ''}`}
      aria-current={route.tab === name ? 'page' : undefined}
      onClick={(event: MouseEvent) => {
        if (isModifiedClick(event)) return;
        event.preventDefault();
        onTab(name);
      }}
    >
      {children}
    </a>
  );
  const changed = context?.changed;
  return (
    <nav className="sp-tabs" aria-label="Stash">
      <div className="sp-tab-row t-scroll">
        {tab('page', 'Page')}
        {tab('source', 'Source')}
        {tab(
          'changes',
          <>
            Changes
            {changed && <Dot label={changed.kind === 'new' ? 'New' : 'Changed'} />}
          </>,
        )}
        {tab('versions', <>Versions {width !== 'phone' && <small>{stash.version}</small>}</>)}
        {tab('details', 'Details')}
        {(ties > 0 || building || route.tab === 'belongs') &&
          tab(
            'belongs',
            <>Belongs {(ties > 0 || !building) && <small>{count(ties)}</small>}</>,
            width === 'phone' ? '' : 'sp-instead',
          )}
      </div>
      {/* On the phone the page lists its files under "Contents". */}
      {(width === 'phone' ? several && route.tab !== 'page' : !listed) &&
        OF_FILES.includes(route.tab) && (
          <Files stash={stash} shown={shown} onFile={onFile} menu={width === 'phone'} />
        )}
      {/* The phone always scrolls. */}
      {width !== 'phone' && route.tab === 'page' && (
        <Seg
          small
          label="View"
          className="sp-views"
          value={view}
          options={VIEWS}
          onChange={pageView.set}
        />
      )}
    </nav>
  );
}

interface FilesProps extends Pick<Props, 'stash' | 'shown' | 'onFile'> {
  /** As a menu, also when there is room. */
  menu: boolean;
}

function Files({ stash, shown, onFile, menu }: FilesProps) {
  const front = shown[0] ?? '';
  const { files } = stash;
  const [sizeRef, size] = useSize<HTMLDivElement>();
  const box = useRef<HTMLDivElement | null>(null);
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      box.current = element;
      return sizeRef(element);
    },
    [sizeRef],
  );

  // Side by side while there is room for all of them, else a menu.
  const names = files.map((file) => file.filename).join('/');
  const [need, setNeed] = useState({ names: '', width: 0 });
  useLayoutEffect(() => {
    const row = box.current?.querySelector<HTMLElement>('.sp-chips');
    if (row) setNeed({ names, width: row.offsetWidth });
  }, [names]);
  const tight = menu || (!!size && need.names === names && need.width > size.width);

  return (
    <div className="sp-files" ref={ref}>
      {tight ? (
        <Menu
          label="Files"
          worded
          button={(props) => (
            <button {...props} className="t-btn ghost sp-file-pick" title={front}>
              <span className="t-cut" dir="auto">
                {front}
              </span>
              <small>
                {files.findIndex((file) => file.filename === front) + 1}/{files.length}
              </small>
              <Icon name="down" size={14} />
            </button>
          )}
        >
          {files.map((file) => (
            <MenuItem
              key={file.filename}
              className="sp-file-item"
              on={file.filename === front}
              hint={formatBytes(fileDataSize(file))}
              title={file.filename}
              onSelect={() => onFile(file.filename)}
            >
              {file.filename}
            </MenuItem>
          ))}
        </Menu>
      ) : (
        <div className="sp-chips">
          {files.map(({ filename }) => (
            <button
              key={filename}
              type="button"
              className={shown.includes(filename) ? 'sp-chip on' : 'sp-chip'}
              aria-current={filename === front || undefined}
              title={filename}
              dir="auto"
              onClick={() => onFile(filename)}
            >
              {filename}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
