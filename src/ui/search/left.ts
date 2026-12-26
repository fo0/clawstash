import { onForget } from '../app/useLoad';
import type { Spot } from './places';

/**
 * How a search looked when it was left, so that the way back finds it again:
 * the way out may lead over a reload of the page. For each search of this
 * browser tab; the list and its scroll position are kept by the shell.
 */
export interface Left {
  tag: string;
  /** The chosen answer or hit, '' for none. */
  at: string;
  place: Spot | null;
  /** How many hits were there. */
  count: number;
  /** How far the text on the right was scrolled. */
  top: number;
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

export const leftAt = (query: string): Left | undefined => all().get(query);

export function leave(query: string, left: Left): void {
  all().delete(query);
  kept = new Map([...all().set(query, left)].slice(-MOST));
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...kept]));
  } catch {
    // Storage is off or full: it lives until the page is loaded again.
  }
}
