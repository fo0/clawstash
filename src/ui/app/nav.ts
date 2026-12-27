import { POP } from './boot';
import { format, parse, screenKey, to, type Route } from './route';

/**
 * Where the reader is, and the way back. Screens use it through `useRoute.ts`.
 *
 * Every history entry keeps what the way back needs: `from` (the address it was
 * opened from, '' for none), the scroll positions of the boxes marked
 * `data-scroll="name"`, and the `data-key` of the element that had the focus.
 * `Screen` puts both back once its data is there.
 *
 * Next.js has its own router on the same history. Our entries carry its mark
 * (`__NA`), so it leaves our writes alone. Its route tree is left out: it
 * belongs to the address the page was loaded with. Its `popstate` listener
 * stands before ours and would write that tree into the entry one comes to; with
 * the tree of an earlier load it asks the server for the page once more and
 * builds everything anew. So the script in `<head>` (`boot.ts`) takes the event
 * before Next does and hands it on as `POP`.
 */
export interface Place {
  scroll: Record<string, number>;
  focus: string;
}
interface Entry extends Partial<Place> {
  id: string;
  from: string;
}
/** `load`: the page was opened here. `go`: a step forward. `back`: over the history. */
export type How = 'load' | 'go' | 'back';
export interface Here {
  route: Route;
  /** Address this entry was opened from, '' when it is the first one. */
  from: string;
  how: How;
  /** Counts arrivals. A changed filter, tab or letter is not one. */
  visit: number;
  /** React key of the screen. */
  mount: string;
}
export interface GoOptions {
  /** A hit of the search was opened: the search stays in the way back. */
  hit?: boolean;
  /** Take the place of this entry, for screens nobody goes back to ("New" after saving). */
  instead?: boolean;
}

const listeners = new Set<() => void>();
const places = new Map<string, Place>();
let entry: Entry = { id: '', from: '' };
let here: Here = { route: to.start(), from: '', how: 'load', visit: 0, mount: '' };
let lastKey = '';
let queue: (() => void)[] | null = null;
let queueTimer = 0;
let writeTimer = 0;

let ids = 0;
const newId = () => `${Date.now().toString(36)}-${++ids}`;
const address = (route: Route) => format(route) + location.hash;

export const getHere = () => here;
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const tell = () => listeners.forEach((listener) => listener());

/** What the entry shown now looked like when it was left, if it was. */
export const placeHere = (): Place | null =>
  places.get(entry.id) ??
  (entry.scroll ? { scroll: entry.scroll, focus: entry.focus ?? '' } : null);

/** Safari refuses more than 100 writes in 30 seconds; the address may lag, the screen may not. */
function write(kind: 'pushState' | 'replaceState', url: string, next: Entry): void {
  clearTimeout(writeTimer);
  writeTimer = 0;
  try {
    history[kind]({ __NA: true, cs: next }, '', url);
  } catch {
    // The entry stays as it was; `here` leads.
  }
}
const flush = () => {
  if (writeTimer) write('replaceState', address(here.route), entry);
};

function keepPlace(): Place {
  const scroll: Record<string, number> = {};
  document.querySelectorAll<HTMLElement>('[data-scroll]').forEach((box) => {
    scroll[box.dataset.scroll ?? ''] = box.scrollTop;
  });
  const place = { scroll, focus: lastKey };
  places.set(entry.id, place);
  return place;
}

/** The element the way back returns to. Also called for clicks: Safari gives links no focus. */
export function noteFocus(target: EventTarget | null): void {
  const at = target instanceof Element ? target.closest<HTMLElement>('main [data-key]') : null;
  if (at) lastKey = at.dataset.key ?? '';
}
/** The element noted last, if it is still there. */
export const notedElement = (key = lastKey): HTMLElement | null =>
  key ? document.querySelector<HTMLElement>(`main [data-key="${CSS.escape(key)}"]`) : null;

function arrive(route: Route, next: Entry, how: How): void {
  const same = screenKey(route) === screenKey(here.route);
  entry = next;
  lastKey = '';
  here = {
    route,
    from: next.from,
    how,
    visit: here.visit + 1,
    mount: same && here.mount ? here.mount : next.id,
  };
}

/** While a step back is on its way, everything else waits for it, and sees where it led. */
export function run(action: () => void): void {
  if (queue) queue.push(action);
  else action();
}
function release(): void {
  clearTimeout(queueTimer);
  const waiting = queue ?? [];
  queue = null;
  waiting.forEach(run);
}

export function go(route: Route, { hit = false, instead = false }: GoOptions = {}): void {
  run(() => {
    const url = format(route);
    if (url === format(here.route)) return;
    flush();
    const leaves = here.route.screen === 'search' && route.screen !== 'search' && !hit;
    if (leaves || instead) {
      if (entry.from === url) return back();
      const next = { id: newId(), from: entry.from };
      arrive(route, next, 'go');
      write('replaceState', url, next);
    } else {
      const left = { ...entry, ...keepPlace() };
      write('replaceState', address(here.route), left);
      const next = { id: newId(), from: format(here.route) };
      arrive(route, next, 'go');
      write('pushState', url, next);
    }
    tell();
  });
}

/** Another filter, tab, sort or letter of the same screen: no new entry, nothing moves. */
export function replace(route: Route, { soon = false }: { soon?: boolean } = {}): void {
  run(() => {
    if (route.screen !== here.route.screen) return go(route, { instead: true });
    if (format(route) === format(here.route)) return;
    here = { ...here, route };
    if (!soon) write('replaceState', address(route), entry);
    else writeTimer ||= window.setTimeout(flush, 250);
    tell();
  });
}

/** One screen back, or home when this is the first one. */
export function back(): void {
  run(() => {
    if (here.from) {
      queue = [];
      // Should the browser not answer, the page must not stay deaf.
      queueTimer = window.setTimeout(release, 1000);
      history.back();
    } else {
      go(to.start());
    }
  });
}

/**
 * The search field: the first letter opens the search, further ones change it,
 * an emptied field leaves it. View, tag and time stay while one types; a search
 * opened anew begins without them. Decided when it runs, not when the key is hit: a
 * step back may still be on its way.
 */
export function searchFor(text: string): void {
  run(() => {
    const { route } = here;
    const open = route.screen === 'search';
    if (!text.trim()) return open ? back() : undefined;
    if (open) replace({ ...route, q: text }, { soon: true });
    else go(to.search(text));
  });
}

function onPop(): void {
  clearTimeout(writeTimer);
  writeTimer = 0;
  const route = parse(location.pathname, location.search);
  const known = (history.state as { cs?: Entry } | null)?.cs;
  if (known) {
    // The left screen still stands: its place can be read.
    if (known.id !== entry.id) {
      keepPlace();
      arrive(route, known, 'back');
    }
  } else {
    // A link to a heading: the browser made the entry and scrolls itself.
    keepPlace();
    entry = { id: newId(), from: format(here.route) };
    here = { ...here, route, from: entry.from };
    write('replaceState', address(route), entry);
  }
  release();
  tell();
}
const onFocus = (event: FocusEvent) => noteFocus(event.target);
const onHide = () => write('replaceState', address(here.route), { ...entry, ...keepPlace() });

/** Takes over history for as long as the GUI stands. Returns the way out. */
export function start(): () => void {
  const route = parse(location.pathname, location.search);
  const known = (history.state as { cs?: Entry } | null)?.cs;
  entry = known ?? { id: newId(), from: '' };
  here = { route, from: entry.from, how: 'load', visit: here.visit + 1, mount: entry.id };
  write('replaceState', address(route), entry);
  const restoration = history.scrollRestoration;
  history.scrollRestoration = 'manual';
  window.addEventListener(POP, onPop);
  // Without the script of the page: a test.
  window.addEventListener('popstate', onPop);
  window.addEventListener('pagehide', onHide);
  document.addEventListener('focusin', onFocus);
  tell();
  return () => {
    clearTimeout(writeTimer);
    clearTimeout(queueTimer);
    writeTimer = 0;
    queue = null;
    history.scrollRestoration = restoration;
    window.removeEventListener(POP, onPop);
    window.removeEventListener('popstate', onPop);
    window.removeEventListener('pagehide', onHide);
    document.removeEventListener('focusin', onFocus);
  };
}
