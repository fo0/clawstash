import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLayer } from '../app/layers';
import { Link } from '../app/Link';
import { PageTab, STASH_TABS } from '../app/parts';
import { TABS, type StashRoute, type Tab } from '../app/route';
import { Screen } from '../app/Screen';
import { useApp } from '../app/store';
import { useKeys } from '../app/useKeys';
import { go, replace, to } from '../app/useRoute';
import { Band } from './Band';
import { editRoute } from './EditLink';
import { FileList } from './FileList';
import { FrameContext } from './frame';
import { Head } from './Head';
import { carryPlace, dropPlace, placeOf } from './place';
import { OF_FILES, Tabs } from './Tabs';
import { useAway, useScrolls } from './useAway';
import { useCue } from './useCue';
import { archive, fileOf, pageView, titleOf, useStash, wrapLines } from './useStash';
import './stash.css';
import './page.css';
import './band.css';
import './edges.css';
import './cue.css';

/** One stash: what it is, what belongs to it, and its files to read. */
export function StashScreen({ route }: { route: StashRoute }) {
  const { width, favorites, toggleFavorite } = useApp();
  const { stash, context, alone, error, gone, unclear, reload } = useStash(route);
  const { tab } = route;

  // A deleted stash loses its star.
  useEffect(() => {
    if (gone && favorites.has(route.id)) toggleFavorite(route.id);
  }, [gone, favorites, toggleFavorite, route.id]);

  const [big, setBig] = useState(false);
  const frame = useMemo(() => ({ big, setBig }), [big]);
  useLayer(big, () => setBig(false));

  /** The files on the page, the one at its top first; the address does not follow while one reads. */
  const [read, setRead] = useState<{ id: string; files: string[] }>({ id: '', files: [] });
  const onFront = useCallback(
    (file: string, shown: readonly string[]) =>
      setRead((old) => {
        const files = [...new Set([file, ...shown])];
        const same = old.id === route.id && old.files.join('/') === files.join('/');
        return same ? old : { id: route.id, files };
      }),
    [route.id],
  );
  const [wish, setWish] = useState(0);
  const reading = tab === 'page' && read.id === route.id && !!read.files[0];
  const front = stash && fileOf(stash, reading ? { file: read.files[0] } : route);
  const shown = reading ? read.files : front ? [front.filename] : [];

  /** Another tab shows the file the reader has in front; a line goes along with its own file only. */
  const at = (next: Tab): StashRoute => {
    const file = front?.filename ?? '';
    const own = !!route.line && file === (route.file || stash?.files[0]?.filename);
    return to.stash(route.id, {
      tab: next,
      file: own ? route.file : file,
      line: own ? route.line : 0,
    });
  };
  const show = (next: Tab) => {
    if (next === tab) return;
    const there = at(next);
    if (tab === 'page' || placeOf(route)) carryPlace(route, there);
    replace(there);
  };
  const openFile = (file: string) => {
    dropPlace(route.id);
    setWish((n) => n + 1);
    replace(to.stash(route.id, { tab, file }));
  };

  useKeys(
    {
      ...Object.fromEntries(TABS.slice(0, 5).map((name, i) => [String(i + 1), () => show(name)])),
      e: () => go(editRoute(route.id)),
      f: () => toggleFavorite(route.id),
      a: () => stash && void archive(stash, !stash.archived),
    },
    !!stash,
  );

  const sheet = useRef<HTMLDivElement>(null);
  const view = pageView.use();
  const wrap = wrapLines.use() === 'true';
  // Source with long lines has a bar at its lower edge too: nothing may lie over that.
  const scrolls = { page: view === 'single', source: wrap, changes: true };
  const over =
    !!stash && width !== 'phone' && tab in scrolls && scrolls[tab as keyof typeof scrolls];
  useAway(sheet, over, [route.id, tab, route.file, wish, view].join('|'));
  useScrolls(sheet, !!stash);
  // Before the first scroll the address says it, unless a kept place leads elsewhere.
  const begun = reading || (tab === 'page' && !placeOf(route)?.file);
  useCue(sheet, over && begun ? (front?.filename ?? '') : '', wish);

  if (!stash) {
    const words = gone
      ? 'There is no stash with this ID. It may have been deleted.'
      : unclear
        ? `More than one stash has an ID that starts with ${route.id}.`
        : error?.message;
    return (
      <Screen title="Stash" ready={!!error}>
        {error && (
          <div className="t-none" role="alert">
            <span>{words}</span>
            <span className="t-acts">
              {!gone && !unclear && (
                <button type="button" className="t-btn main" onClick={reload}>
                  Try again
                </button>
              )}
              {unclear && (
                <Link className="t-btn main" to={to.search(route.id)} instead>
                  Search for it
                </Link>
              )}
              <Link className="t-btn" to={to.start()} instead>
                All stashes
              </Link>
            </span>
          </div>
        )}
      </Screen>
    );
  }

  const Other = tab === 'page' ? null : STASH_TABS[tab];
  const listed = width === 'wide' && stash.files.length > 1 && OF_FILES.includes(tab);
  const banded = width !== 'phone' && tab !== 'details' && tab !== 'belongs' && !alone;
  return (
    <Screen title={titleOf(stash)} className={`sp ${big ? 'big' : ''} ${over ? 'sp-over' : ''}`}>
      <Head stash={stash} context={context} file={front} />
      <Tabs
        stash={stash}
        context={context}
        route={route}
        shown={shown}
        listed={listed}
        hrefOf={at}
        onTab={show}
        onFile={openFile}
      />
      <FrameContext value={frame}>
        <div className="sp-sheet" ref={sheet}>
          {listed && <FileList files={stash.files} shown={shown} onFile={openFile} />}
          <div className="sp-body">
            {Other ? (
              <Other stash={stash} context={context} route={route} wish={wish} />
            ) : (
              <PageTab
                stash={stash}
                context={context}
                route={route}
                wish={wish}
                onFront={onFront}
              />
            )}
          </div>
        </div>
      </FrameContext>
      {banded && <Band context={context} onMore={() => show('belongs')} />}
    </Screen>
  );
}
