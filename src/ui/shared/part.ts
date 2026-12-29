import {
  createElement,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import { NoPart } from './NoPart';

/** All of them, in the order in which their modules came. */
const parts: (() => Promise<void>)[] = [];

/** Resolves when the browser has nothing to do. */
export const idle = () =>
  new Promise<unknown>((resolve) => {
    if ('requestIdleCallback' in window) requestIdleCallback(resolve, { timeout: 2000 });
    else setTimeout(resolve, 100);
  });

/**
 * Loads every part ahead, one after the other while the browser has nothing to
 * do: a click then needs no network, also when the server is gone or is another
 * version by then. One that names further parts puts them at the end. Ends when
 * the app is taken down.
 */
export async function loadParts(end?: AbortSignal): Promise<void> {
  for (const get of parts) {
    if (end?.aborted) return;
    await idle();
    await get().catch(() => {});
  }
}

/**
 * A part of the screen in a chunk of its own, style sheet included; undefined
 * until it is there. Not `dynamic` of Next: React holds back what a fallback
 * stood for by up to 300 ms, once more for each one inside another.
 *
 *     const plane = part(() => import('./Plane'));
 *     const Plane = plane.use(!!size)?.Plane;
 *     const { it, again } = plane.useLoaded(!!size);   `again` when it did not come, for `NoPart`
 *     plane.soon();                   asks for it before it is drawn
 *
 * `lazily` is the same as a component that draws nothing until it can:
 *
 *     const Content = lazily(() => import('../content/Content').then((it) => it.Content));
 */
export function part<T>(load: () => Promise<T>) {
  let loaded: T | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  const now = () => loaded;
  // A load that failed is not kept, here or in the browser: the next one asks the server.
  const get = async () => {
    loaded ??= await load();
    listeners.forEach((listener) => listener());
  };
  parts.push(get);

  const useLoaded = (wanted: boolean): { it?: T; again?: () => Promise<void> } => {
    const there = useSyncExternalStore(subscribe, now, now);
    const [lost, setLost] = useState(false);
    const missing = wanted && !there;
    useEffect(() => {
      if (missing) get().catch(() => setLost(true));
    }, [missing]);
    return { it: wanted ? there : undefined, again: missing && lost ? get : undefined };
  };
  return {
    /** Asks for it early. A failure shows where the part is used. */
    soon: () => void get().catch(() => {}),
    useLoaded,
    /** For what the screen can do without: a failure is not told. */
    use: (wanted: boolean): T | undefined => useLoaded(wanted).it,
  };
}

export type Lazily<P> = ((props: P) => ReactNode) & { soon: () => void };

export function lazily<P extends object>(load: () => Promise<ComponentType<P>>): Lazily<P> {
  const { useLoaded, soon } = part(load);
  function Lazily(props: P) {
    const { it, again } = useLoaded(true);
    if (it) return createElement(it, props);
    return again ? createElement(NoPart, { again }) : null;
  }
  return Object.assign(Lazily, { soon });
}
