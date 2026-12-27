import { lazily, part } from '../shared/part';

/**
 * What comes in a chunk of its own and can be asked for before the screen
 * around it is there (`ahead.ts`). Style sheets come with it, in the order in
 * which the chunks are asked for.
 */

export const SCREENS = {
  map: lazily(() => import('../map/MapScreen').then((it) => it.MapScreen)),
  table: lazily(() => import('../table/TableScreen').then((it) => it.TableScreen)),
  stash: lazily(() => import('../stash/StashScreen').then((it) => it.StashScreen)),
  search: lazily(() => import('../search/SearchScreen').then((it) => it.SearchScreen)),
  edit: lazily(() => import('../edit/EditScreen').then((it) => it.EditScreen)),
  settings: lazily(() => import('../settings/SettingsScreen').then((it) => it.SettingsScreen)),
};

/** The hits of a search on the map: nobody who only reads the list waits for it. */
export const HitMap = part(() => import('../search/HitMap'));

/** The tabs of a stash: its head and the band stand before the text is there. */
export const PageTab = lazily(() => import('../stash/PageTab').then((it) => it.PageTab));
export const STASH_TABS = {
  source: lazily(() => import('../stash/SourceTab').then((it) => it.SourceTab)),
  changes: lazily(() => import('../stash/ChangesTab').then((it) => it.ChangesTab)),
  versions: lazily(() => import('../stash/VersionsTab').then((it) => it.VersionsTab)),
  details: lazily(() => import('../stash/DetailsTab').then((it) => it.DetailsTab)),
  belongs: lazily(() => import('../stash/BelongsTab').then((it) => it.BelongsTab)),
};

/** Rarely seen parts of the shell. */
export const Help = lazily(() => import('./Help').then((it) => it.Help));
export const Login = lazily(() => import('./Login').then((it) => it.Login));

/** For screens where the text is not the first thing one sees. */
export const Content = lazily(() => import('../content/Content').then((it) => it.Content));
/** Nobody who only reads pays for it. */
export const TextEditor = lazily(() => import('../edit/TextEditor').then((it) => it.default));
