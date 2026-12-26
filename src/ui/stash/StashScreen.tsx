import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLayer } from '../app/layers';
import { Link } from '../app/Link';
import { TABS, type StashRoute, type Tab } from '../app/route';
import { Screen } from '../app/Screen';
import { useApp } from '../app/store';
import { useKeys } from '../app/useKeys';
import { go, replace, to } from '../app/useRoute';
import { Band } from './Band';
import { FrameContext } from './frame';
import { Head } from './Head';
import { carryPlace, dropPlace, placeOf } from './place';
import { Tabs } from './Tabs';
import { archive, fileOf, titleOf, useStash } from './useStash';
import './stash.css';

// Each tab is a chunk of its own: the head and the band stand before the text is there.
const PageTab = dynamic(() => import('./PageTab').then((it) => it.PageTab), { ssr: false });
const TAB = {
  source: dynamic(() => import('./SourceTab').then((it) => it.SourceTab), { ssr: false }),
  changes: dynamic(() => import('./ChangesTab').then((it) => it.ChangesTab), { ssr: false }),
  versions: dynamic(() => import('./VersionsTab').then((it) => it.VersionsTab), { ssr: false }),
  details: dynamic(() => import('./DetailsTab').then((it) => it.DetailsTab), { ssr: false }),
  belongs: dynamic(() => import('./BelongsTab').then((it) => it.BelongsTab), { ssr: false }),
};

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
      e: () => go(to.edit(route.id)),
      f: () => toggleFavorite(route.id),
      a: () => stash && void archive(stash, !stash.archived),
    },
    !!stash,
  );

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

  const Other = tab === 'page' ? null : TAB[tab];
  const banded = width !== 'phone' && tab !== 'details' && tab !== 'belongs' && !alone;
  return (
    <Screen title={titleOf(stash)} className={big ? 'sp big' : 'sp'}>
      <Head stash={stash} context={context} file={front} />
      <Tabs
        stash={stash}
        context={context}
        route={route}
        shown={shown}
        hrefOf={at}
        onTab={show}
        onFile={openFile}
      />
      <FrameContext value={frame}>
        <div className="sp-sheet">
          {Other ? (
            <Other stash={stash} context={context} route={route} wish={wish} />
          ) : (
            <PageTab stash={stash} context={context} route={route} wish={wish} onFront={onFront} />
          )}
        </div>
      </FrameContext>
      {banded && (!context || context.total > 0) && (
        <Band context={context} onMore={() => show('belongs')} />
      )}
    </Screen>
  );
}
