import { onForget } from '../app/useLoad';
import type { Spot } from './spots';

/**
 * How a search looked when it was left, so that the way back finds it again:
 * the way out may lead over a reload of the page. For each search of this
 * browser tab; the list and its scroll position are kept by the shell.
 */
export interface Left {
  /** The chosen answer or hit, '' for none. */
  at: string;
  place: Spot | null;
  /** How many hits were there. */
  count: number;
  /** How far the text on the right was scrolled. */
  top: number;
  /** Which screen that was (`Here`): from its own map one comes back to it too. */
  mount: string;
}

const KEY = 'clawstash_search';
const MOST = 10;

let kept: Map<string, Left> | null = null;
function all(): Map<string, Left> {
  if (kept) return kept;
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    kept = new Map(Array.isArray(raw) ? (raw as [string, Left][]) : []);
  } catch {
    kept = new Map();
  }
  return kept;
}

onForget(() => {
  kept = null;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept there either.
  }
});

/** With another tag it is another search. */
const keyOf = (query: string, tag: string) => JSON.stringify([tag, query]);

export const leftAt = (query: string, tag: string): Left | undefined =>
  all().get(keyOf(query, tag));

export function leave(query: string, tag: string, left: Left): void {
  const key = keyOf(query, tag);
  all().delete(key);
  kept = new Map([...all().set(key, left)].slice(-MOST));
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...kept]));
  } catch {
    // Storage is off or full: it lives until the page is loaded again.
  }
}
