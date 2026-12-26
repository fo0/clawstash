import dynamic from 'next/dynamic';
import { useEffect, useLayoutEffect, useState } from 'react';
import ErrorBoundary from '../../components/ErrorBoundary';
import { Help } from './Help';
import { Login } from './Login';
import { go, start } from './nav';
import { to, type Route } from './route';
import { AppProvider } from './store';
import { applyTheme, startSetting, themeSetting } from './theme';
import { Toasts } from './Toasts';
import { TopBar } from './TopBar';
import { useEscape, useKeys } from './useKeys';
import { useHere } from './useRoute';
import { useSession } from './useSession';
import './theme.css';
import './buttons.css';
import './fields.css';
import './layers.css';
import './changes.css';
import './app.css';
import './kept.css';

// One chunk for each screen, style sheet included.
const load = {
  map: () => import('../map/MapScreen').then((it) => it.MapScreen),
  table: () => import('../table/TableScreen').then((it) => it.TableScreen),
  stash: () => import('../stash/StashScreen').then((it) => it.StashScreen),
  search: () => import('../search/SearchScreen').then((it) => it.SearchScreen),
  edit: () => import('../edit/EditScreen').then((it) => it.EditScreen),
  settings: () => import('../settings/SettingsScreen').then((it) => it.SettingsScreen),
};
const MapScreen = dynamic(load.map, { ssr: false });
const TableScreen = dynamic(load.table, { ssr: false });
const StashScreen = dynamic(load.stash, { ssr: false });
const SearchScreen = dynamic(load.search, { ssr: false });
const EditScreen = dynamic(load.edit, { ssr: false });
const SettingsScreen = dynamic(load.settings, { ssr: false });

function ScreenOf({ route }: { route: Route }) {
  const first = startSetting.use();
  switch (route.screen) {
    case 'start':
      return (route.view || first) === 'map' ? (
        <MapScreen route={route} />
      ) : (
        <TableScreen route={route} />
      );
    case 'stash':
      return <StashScreen route={route} />;
    case 'search':
      return <SearchScreen route={route} />;
    case 'edit':
    case 'new':
      return <EditScreen route={route} />;
    case 'settings':
      return <SettingsScreen route={route} />;
  }
}

function Shell() {
  const { route, mount } = useHere();
  const [help, setHelp] = useState(false);
  useKeys({ n: () => go(to.fresh()), '?': () => setHelp(true) });
  useEscape(true);
  // The other screens come while nothing else happens: then a click needs no network.
  useEffect(() => {
    const timer = setTimeout(() => Object.values(load).forEach((it) => void it()), 1500);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <a
        href="#main"
        className="ap-skip t-btn"
        onClick={(event) => {
          event.preventDefault();
          document.querySelector<HTMLElement>('main h1')?.focus();
        }}
      >
        Skip to content
      </a>
      <TopBar />
      {/* A screen that breaks leaves the bar standing; the next one starts anew. */}
      <ErrorBoundary key={mount}>
        <ScreenOf route={route} />
      </ErrorBoundary>
      {help && <Help onClose={() => setHelp(false)} />}
    </>
  );
}

/** The new GUI: theme, history, session, then the bar and one screen. */
export default function App() {
  const theme = themeSetting.use();
  const { session, signIn, signOut } = useSession();
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => applyTheme(theme), [theme]);
  useLayoutEffect(() => {
    const stop = start();
    setReady(true);
    return stop;
  }, []);
  const locked = session?.authRequired && !session.authenticated;
  useEffect(() => {
    if (locked) document.title = 'Sign in · ClawStash';
  }, [locked]);
  return (
    <div className="t-root">
      {ready && session && !locked && (
        <AppProvider session={session} signOut={signOut}>
          <Shell />
        </AppProvider>
      )}
      {locked && <Login onSignIn={signIn} />}
      <Toasts />
    </div>
  );
}
