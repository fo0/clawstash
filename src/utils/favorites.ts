// Per-stash favorite (pin-to-top) state.
//
// Persistence: a JSON-encoded array under a stable localStorage key. We hold the
// in-memory state as a `Set<string>` for O(1) membership checks during render,
// but always serialize as a plain array.
//
// Pure helpers live here (no React) so they can be unit-tested directly and
// reused by tests + components.

export const FAVORITES_KEY = 'clawstash_favorite_stashes';

/**
 * Read favorite stash ids from localStorage. Safe to call during SSR
 * (returns empty set if `window` / `localStorage` is unavailable) and on
 * corrupted JSON (returns empty set).
 */
export function loadFavoriteIds(): Set<string> {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return new Set();
  }
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    // Defensive filter: only keep strings — anything else means a corrupted
    // or hand-edited entry, which we silently drop instead of crashing the UI.
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

/**
 * Persist favorite stash ids to localStorage. No-op during SSR.
 */
export function saveFavoriteIds(ids: ReadonlySet<string>): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...ids]));
  } catch {
    // Quota exceeded / private mode — favorites stay in memory only.
  }
}

/**
 * Return a NEW set with `id` toggled. The input is not mutated, so this is
 * safe to use directly inside a React state updater.
 */
export function toggleFavorite(ids: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ids);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}
