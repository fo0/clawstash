import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ErrorBoundary from '../../components/ErrorBoundary';
import { Lost } from './Lost';
import { go, start } from './nav';
import { Help, Login, SCREENS } from './parts';
import { to, type Route } from './route';
import { useShown } from './shown';
import { AppProvider } from './store';
import { applyTheme, startSetting, themeSetting } from './theme';
import { Toasts } from './Toasts';
import { TopBar } from './TopBar';
import { useEscape, useKeys } from './useKeys';
import { useHere } from './useRoute';
import { useSession } from './useSession';
import { loadParts, part } from '../shared/part';
import './theme.css';
import './buttons.css';
import './fields.css';
import './layers.css';
import './changes.css';
import './forced.css';
import './app.css';
import './kept.css';

function ScreenOf({ route }: { route: Route }) {
  const first = startSetting.use();
  switch (route.screen) {
    case 'start':
      return (route.view || first) === 'map' ? (
        <SCREENS.map route={route} />
      ) : (
        <SCREENS.table route={route} />
      );
    case 'stash':
      return <SCREENS.stash route={route} />;
    case 'search':
      return <SCREENS.search route={route} />;
    case 'edit':
    case 'new':
      return <SCREENS.edit route={route} />;
    case 'settings':
      return <SCREENS.settings route={route} />;
  }
}

function Shell() {
  const { route, mount } = useHere();
  const [help, setHelp] = useState(false);
  useKeys({ n: () => go(to.fresh()), '?': () => setHelp(true) });
  useEscape(true);
  // Everything else comes a moment after the first screen.
  const shown = useShown();
  useEffect(() => {
    if (!shown) return;
    const end = new AbortController();
    const timer = setTimeout(() => void loadParts(end.signal), 1000);
    return () => {
      clearTimeout(timer);
      end.abort();
    };
  }, [shown]);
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

/** Nothing that has the focus goes away before the first screen is there. */
const focusPart = part(() => import('./keepFocus'));

/** The GUI: theme, history, session, then the bar and one screen. */
export default function App() {
  const theme = themeSetting.use();
  const { session, lost, check, signIn, signOut } = useSession();
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => applyTheme(theme), [theme]);
  useLayoutEffect(() => {
    const stop = start();
    setReady(true);
    return stop;
  }, []);
  const root = useRef<HTMLDivElement>(null);
  const keepFocus = focusPart.use(useShown())?.keepFocus;
  useEffect(() => keepFocus?.(root.current!), [keepFocus]);
  const locked = session?.authRequired && !session.authenticated;
  useEffect(() => {
    if (locked) document.title = 'Sign in · ClawStash';
  }, [locked]);
  return (
    <div className="t-root" ref={root}>
      {ready && session && !locked && (
        <AppProvider session={session} signOut={signOut}>
          <Shell />
        </AppProvider>
      )}
      {lost && <Lost onAgain={check} />}
      {locked && <Login onSignIn={signIn} />}
      <Toasts locked={locked} />
    </div>
  );
}
