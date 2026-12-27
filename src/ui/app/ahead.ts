import { api } from '../../api';
import { askOf, keyOf, spanSetting } from '../map/span';
import { Content, HitMap, PageTab, SCREENS, STASH_TABS, TextEditor } from './parts';
import { parse, type Route } from './route';
import { startSetting } from './theme';
import { askAhead } from './useLoad';
import { beginSession } from './useSession';

const FULL_ID = /^[0-9a-f-]{36}$/i;

function askStash(id: string): void {
  askAhead(`stash/${id}`, () => api.getStash(id));
  // Under a short id the answer would never be looked for.
  if (FULL_ID.test(id)) askAhead(`stash/${id}/related`, () => api.getRelated(id));
}

function askFor(route: Route): void {
  switch (route.screen) {
    case 'start': {
      const view = route.view || startSetting.get();
      SCREENS[view].soon();
      const span = spanSetting.get();
      if (view === 'map') askAhead(keyOf(span), askOf(span));
      return;
    }
    case 'stash':
      SCREENS.stash.soon();
      (route.tab === 'page' ? PageTab : STASH_TABS[route.tab]).soon();
      return askStash(route.id);
    case 'search':
      SCREENS.search.soon();
      if (route.q && route.view === 'map') HitMap.soon();
      // The text beside the list; the phone has none.
      else if (route.q && innerWidth >= 700) Content.soon();
      return;
    case 'edit':
    case 'new': {
      SCREENS.edit.soon();
      TextEditor.soon();
      const id = route.screen === 'edit' ? route.id : route.from;
      if (id) askAhead(`stash/${id}`, () => api.getStash(id));
      return;
    }
    case 'settings':
      SCREENS.settings.soon();
      if (route.area === 'mcp') Content.soon();
  }
}

/**
 * The first load: everything the address already says is needed, code and data
 * at once and not one after the other. The shell and the screens then find it
 * under way. What fails here is asked for again where it is used.
 */
export function ahead(): void {
  beginSession();
  // The shell stands first and its style sheets above theirs: this runs with it.
  askFor(parse(location.pathname, location.search));
}
