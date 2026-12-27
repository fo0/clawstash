import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * Loads what a screen shows and keeps the last 30 answers, so Back shows the
 * page at once and refreshes it behind the scenes.
 *
 *     const { data, error, reload } = useLoad(`stash/${id}`, () => api.getStash(id));
 *     if (!data) return error ? <…/> : null;
 *
 * The key names the answer: everything the call depends on belongs into it, and
 * two places with the same key share one answer. `null` as key loads nothing.
 * Refreshed when the key is used again, when the window gets the focus back, by
 * `reload()`, and by `refresh('stash/')` for all keys that start with it.
 * After a write: `put(key, answer)` if the server returned it, else `refresh`.
 */
interface Answer {
  data?: unknown;
  error?: Error;
  busy: boolean;
  /** One number for each start, 0 before: only the last request for a key answers. */
  turn: number;
  at: number;
}
export interface Loaded<T> {
  /** The last good answer; stays while a refresh runs and when it fails. */
  data: T | undefined;
  /** Why the last try failed, until one works. */
  error: Error | undefined;
  busy: boolean;
  reload: () => void;
  put: (data: T) => void;
}

const KEEP = 30;
/** Focus events come in bursts; an answer this young is not asked for again. */
const FRESH_MS = 2000;
const NONE: Answer = { busy: false, turn: 0, at: 0 };

const answers = new Map<string, Answer>();
const listeners = new Set<() => void>();
const active = new Map<string, Set<() => void>>();
/** Over all keys and sign-outs: what was asked for the last reader never answers this one. */
let turns = 0;
let onError: ((error: Error) => void) | null = null;

const tell = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function set(key: string, answer: Answer): void {
  // The newest use is last; what is on the screen is never dropped.
  answers.delete(key);
  answers.set(key, answer);
  for (const old of answers.keys()) {
    if (answers.size <= KEEP) break;
    if (!active.has(old)) answers.delete(old);
  }
  tell();
}

/** `quiet`: nobody is told of a failure as long as nobody shows the answer. */
function load(key: string, fetcher: () => Promise<unknown>, quiet = false): void {
  const before = answers.get(key) ?? NONE;
  const turn = ++turns;
  set(key, { ...before, busy: true, turn });
  const done = (more: Partial<Answer>) => {
    const now = answers.get(key);
    if (now?.turn === turn) set(key, { ...now, busy: false, at: Date.now(), ...more });
  };
  fetcher().then(
    (data) => done({ data, error: undefined }),
    (reason: unknown) => {
      if (quiet && !active.has(key)) {
        if (answers.get(key)?.turn === turn) answers.delete(key);
        return;
      }
      const error = reason instanceof Error ? reason : new Error(String(reason));
      done({ error });
      onError?.(error);
    },
  );
}

/** Puts an answer in without asking, for data that came with another one. */
export function put(key: string, data: unknown): void {
  set(key, { data, busy: false, turn: ++turns, at: Date.now() });
}

/** The answer kept for a key, for who changes several at once with `put`. */
export const peek = <T>(key: string): T | undefined => answers.get(key)?.data as T | undefined;

/**
 * Asks before the screen that shows the answer is there, so code and data come
 * side by side. After a failure the screen asks for itself.
 */
export function askAhead(key: string, fetcher: () => Promise<unknown>): void {
  if (!answers.has(key)) load(key, fetcher, true);
}

/** Asks again for all keys with this start that are on the screen, forgets the others. */
export function refresh(prefix = ''): void {
  for (const key of [...answers.keys()]) {
    if (!key.startsWith(prefix)) continue;
    const loaders = active.get(key);
    if (loaders) [...loaders][0]?.();
    else answers.delete(key);
  }
}

/** How the keys start of what was deleted, as long as the way out leads past its pages. */
const dead = new Set<string>();
/**
 * After a delete: like `refresh()`, but nobody asks for keys with this start any
 * more, however old the answers are, until the returned function is called.
 * Then nothing of them is kept.
 */
export function without(prefix: string): () => void {
  dead.add(prefix);
  refresh();
  return () => {
    refresh(prefix);
    dead.delete(prefix);
  };
}

/** For the shell: told of every failed load (a session that ended). */
export function onLoadError(listener: ((error: Error) => void) | null): void {
  onError = listener;
}
const forgetters = new Set<() => void>();
/** For what a module keeps besides the answers: called when the reader signs out. */
export function onForget(forget: () => void): void {
  forgetters.add(forget);
}
/** Signed out: nothing of the last reader stays. */
export function forgetAll(): void {
  answers.clear();
  forgetters.forEach((forget) => forget());
  tell();
}

export function useLoad<T>(key: string | null, fetcher: () => Promise<T>): Loaded<T> {
  const latest = useRef(fetcher);
  useEffect(() => {
    latest.current = fetcher;
  });
  const get = () => (key === null ? NONE : (answers.get(key) ?? NONE));
  const answer = useSyncExternalStore(subscribe, get, get);
  const reload = useCallback(() => {
    if (key === null || [...dead].some((prefix) => key.startsWith(prefix))) return;
    load(key, () => latest.current());
  }, [key]);

  useEffect(() => {
    if (key === null) return;
    const loaders = active.get(key) ?? new Set();
    active.set(key, loaders.add(reload));
    const ask = () => {
      const { busy, error, at } = answers.get(key) ?? NONE;
      if (!busy && (error || Date.now() - at > FRESH_MS)) reload();
    };
    // Shown at once from the last time, and asked for again.
    ask();
    window.addEventListener('focus', ask);
    return () => {
      window.removeEventListener('focus', ask);
      loaders.delete(reload);
      if (loaders.size === 0) active.delete(key);
    };
  }, [key, reload]);

  return {
    data: answer.data as T | undefined,
    error: answer.error,
    // Before the first effect ran nothing is on its way yet, but it will be.
    busy: answer.busy || (key !== null && answer.turn === 0),
    reload,
    put: useCallback((data: T) => key !== null && put(key, data), [key]),
  };
}
