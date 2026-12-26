import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { AdminSessionInfo } from '../../types';
import {
  FAVORITES_KEY,
  loadFavoriteIds,
  saveFavoriteIds,
  toggleFavorite,
} from '../../utils/favorites';

/**
 * What every screen may need and no address holds:
 *
 *     const { width, favorites, toggleFavorite } = useApp();
 *
 * Not in here: data of the server (`useLoad`), moving around (`useRoute`),
 * notices (`say`, `fail` in `toast.ts`), theme and start view (`theme.ts`).
 */
export type Width = 'phone' | 'narrow' | 'wide';

interface AppState {
  /** Phone below 700 px, narrow below 1100. For another structure; for sizes use CSS. */
  width: Width;
  /** Tokens, backup and settings may be read and changed. */
  admin: boolean;
  /** Undefined when no password is set: there is nothing to sign out of. */
  signOut: (() => Promise<void>) | undefined;
  /** Ids of the starred stashes, of this browser. */
  favorites: ReadonlySet<string>;
  toggleFavorite: (id: string) => void;
}

/** Another tab of this browser set or took a star. */
const onOtherTab = (tell: () => void) => {
  // Without a key everything was cleared.
  const onStorage = ({ key }: StorageEvent) => (key === null || key === FAVORITES_KEY) && tell();
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
};

const Context = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(Context);
  if (!state) throw new Error('useApp outside of the app');
  return state;
}

const onResize = (tell: () => void) => {
  window.addEventListener('resize', tell);
  return () => window.removeEventListener('resize', tell);
};
const readWidth = (): Width => (innerWidth < 700 ? 'phone' : innerWidth < 1100 ? 'narrow' : 'wide');

interface Props {
  session: AdminSessionInfo;
  signOut: () => Promise<void>;
  children: ReactNode;
}

export function AppProvider({ session, signOut, children }: Props) {
  const width = useSyncExternalStore(onResize, readWidth, () => 'wide' as const);
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(loadFavoriteIds);
  useEffect(() => onOtherTab(() => setFavorites(loadFavoriteIds())), []);
  const toggle = useCallback((id: string) => {
    // Read again: another tab may have changed them meanwhile.
    const next = toggleFavorite(loadFavoriteIds(), id);
    saveFavoriteIds(next);
    setFavorites(next);
  }, []);
  const { authRequired, scopes } = session;
  const state = useMemo<AppState>(
    () => ({
      width,
      admin: !scopes || scopes.includes('admin'),
      signOut: authRequired ? signOut : undefined,
      favorites,
      toggleFavorite: toggle,
    }),
    [width, scopes, authRequired, signOut, favorites, toggle],
  );
  return <Context value={state}>{children}</Context>;
}
