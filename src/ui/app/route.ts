/**
 * Every address of the GUI, both ways, without a browser.
 *
 * `to.*` builds a route, `format` its address, `parse` reads one back. Unknown
 * or old addresses come out as the route that took their place; the shell then
 * replaces the address by `format(route)`. A screen gets its route as a prop:
 *
 *     <Link to={to.stash(id, { tab: 'changes' })}>caddy</Link>
 *     replace({ ...route, only: 'changed' });            // a filter, no new entry
 */
export const ONLY = ['changed', 'fav', 'archived', 'ended'] as const;
export const TABS = ['page', 'source', 'changes', 'versions', 'details', 'belongs'] as const;
export const AREAS = [
  'tokens',
  'backup',
  'agents',
  'storage',
  'mcp',
  'rest',
  'general',
  'about',
] as const;

export type Only = (typeof ONLY)[number];
export type Tab = (typeof TABS)[number];
export type Area = (typeof AREAS)[number];

/** Map or table. `view: ''` is what the setting "Starts with" says; '' always means "not given". */
export interface StartRoute {
  screen: 'start';
  view: 'map' | 'table' | '';
  only: Only | '';
  tag: string;
  /** A column of the table, in letters. */
  sort: string;
  dir: 'asc' | 'desc' | '';
}
export interface StashRoute {
  screen: 'stash';
  /** Full or short id; the screen replaces a short one by the full one. */
  id: string;
  tab: Tab;
  file: string;
  /** 0 = none. */
  line: number;
  /** A version ("7") or two of them to compare ("5-7"). */
  v: string;
}
export interface EditRoute {
  screen: 'edit';
  id: string;
  /** Where writing begins; '' is the first file. */
  file: string;
  /** 0 = its start. */
  line: number;
}
export interface NewRoute {
  screen: 'new';
  /** The stash to copy from. */
  from: string;
  /** What the `+` menu took in: see `useBegun` in `begin.ts`. */
  as: 'file' | 'clipboard' | '';
}
export interface SearchRoute {
  screen: 'search';
  q: string;
}
export interface SettingsRoute {
  screen: 'settings';
  /** '' is the board. */
  area: Area | '';
}
export type Route = StartRoute | StashRoute | EditRoute | NewRoute | SearchRoute | SettingsRoute;

type Rest<R extends Route, K extends string = never> = Partial<Omit<R, 'screen' | K>>;

export const to = {
  start: (more: Rest<StartRoute> = {}): StartRoute => ({
    screen: 'start',
    view: '',
    only: '',
    tag: '',
    sort: '',
    dir: '',
    ...more,
  }),
  stash: (id: string, more: Rest<StashRoute, 'id'> = {}): StashRoute => ({
    screen: 'stash',
    id,
    tab: 'page',
    file: '',
    line: 0,
    v: '',
    ...more,
  }),
  edit: (id: string, more: Rest<EditRoute, 'id'> = {}): EditRoute => ({
    screen: 'edit',
    id,
    file: '',
    line: 0,
    ...more,
  }),
  fresh: (more: Rest<NewRoute> = {}): NewRoute => ({ screen: 'new', from: '', as: '', ...more }),
  search: (q = ''): SearchRoute => ({ screen: 'search', q }),
  settings: (area: Area | '' = ''): SettingsRoute => ({ screen: 'settings', area }),
};

const one = <T extends string>(list: readonly T[], value: string | null | undefined): T | '' =>
  list.find((item) => item === value) ?? '';

/** Ids are hex with dashes; anything a server could not know leads home instead. */
const ID = /^[0-9a-f][0-9a-f-]*$/i;

function parts(pathname: string): string[] {
  try {
    return pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return [];
  }
}

export function parse(pathname: string, search = ''): Route {
  const [first, second, third] = parts(pathname);
  const query = new URLSearchParams(search);
  const text = (name: string) => query.get(name) ?? '';

  if (first === 'stash' && second && ID.test(second)) {
    const at = Number(text('line'));
    const line = Number.isSafeInteger(at) && at > 0 ? at : 0;
    if (third === 'edit') return to.edit(second, { file: text('file'), line });
    const v = text('v');
    return to.stash(second, {
      tab: one(TABS, text('tab')) || 'page',
      file: text('file'),
      line,
      v: /^\d+(-\d+)?$/.test(v) ? v : '',
    });
  }
  if (first === 'new') {
    const from = text('from');
    return to.fresh({
      from: ID.test(from) ? from : '',
      as: one(['file', 'clipboard'] as const, text('as')),
    });
  }
  if (first === 'search') return to.search(text('q'));
  if (first === 'settings') return to.settings(second === 'api' ? 'tokens' : one(AREAS, second));
  if (first === 'graph') return to.start({ view: 'map' });
  if (first) return to.start();
  return to.start({
    view: one(['map', 'table'] as const, text('view')),
    only: one(ONLY, text('only')),
    tag: text('tag'),
    sort: /^[a-z]+$/.test(text('sort')) ? text('sort') : '',
    dir: one(['asc', 'desc'] as const, text('dir')),
  });
}

function withQuery(path: string, values: Record<string, string | number>): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) if (value) query.set(name, String(value));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

export function format(route: Route): string {
  switch (route.screen) {
    case 'start': {
      const { view, only, tag, sort, dir } = route;
      return withQuery('/', { view, only, tag, sort, dir });
    }
    case 'stash': {
      const { id, tab, file, line, v } = route;
      return withQuery(`/stash/${id}`, { tab: tab === 'page' ? '' : tab, file, line, v });
    }
    case 'edit':
      return withQuery(`/stash/${route.id}/edit`, { file: route.file, line: route.line });
    case 'new':
      return withQuery('/new', { from: route.from, as: route.as });
    case 'search':
      return withQuery('/search', { q: route.q });
    case 'settings':
      return route.area ? `/settings/${route.area}` : '/settings';
  }
}

/** What stays mounted: the same text means the same screen with other filters, tabs or letters. */
export function screenKey(route: Route): string {
  return 'id' in route ? `${route.screen}:${route.id}` : route.screen;
}

/** The same thing in the GUI of today, for the screens that are not built yet. */
export function oldUrl(route: Route): string {
  const path = () => {
    if (route.screen === 'start' || route.screen === 'search') return '/';
    if (route.screen === 'new') return '/new';
    if (route.screen === 'stash') return `/stash/${route.id}`;
    if (route.screen === 'edit') return `/stash/${route.id}/edit`;
    if (['tokens', 'agents', 'mcp', 'rest'].includes(route.area)) return '/settings/api';
    return format(route);
  };
  return `${path()}?ui=old`;
}
