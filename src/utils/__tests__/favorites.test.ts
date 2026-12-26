import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadFavoriteIds, saveFavoriteIds, toggleFavorite } from '../favorites';

const STORAGE_KEY = 'clawstash_favorite_stashes';

// Minimal in-memory localStorage stub. The real one is a `Storage` object,
// but only the four methods used by our utils are needed here.
function installLocalStorageStub() {
  const store = new Map<string, string>();
  const stub = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  } as unknown as Storage;
  vi.stubGlobal('localStorage', stub);
  // `loadFavoriteIds` also guards on `window`; provide a minimal stub.
  vi.stubGlobal('window', { localStorage: stub });
  return stub;
}

describe('toggleFavorite', () => {
  it('adds an id when not present', () => {
    const initial = new Set<string>(['a']);
    const next = toggleFavorite(initial, 'b');
    expect([...next].sort()).toEqual(['a', 'b']);
  });

  it('removes an id when already present', () => {
    const initial = new Set<string>(['a', 'b']);
    const next = toggleFavorite(initial, 'a');
    expect([...next]).toEqual(['b']);
  });

  it('does not mutate the input set', () => {
    const initial = new Set<string>(['a']);
    const snapshot = [...initial];
    toggleFavorite(initial, 'b');
    toggleFavorite(initial, 'a');
    expect([...initial]).toEqual(snapshot);
  });

  it('returns a different set instance even when toggling produces same content', () => {
    // Toggling on then off yields the same content but should still be a new
    // reference so React state updates trigger correctly.
    const initial = new Set<string>(['a']);
    const after = toggleFavorite(initial, 'b');
    expect(after).not.toBe(initial);
  });
});

describe('localStorage persistence', () => {
  beforeEach(() => {
    installLocalStorageStub();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns an empty set when nothing is stored', () => {
    expect(loadFavoriteIds().size).toBe(0);
  });

  it('round-trips ids through localStorage', () => {
    saveFavoriteIds(new Set(['x', 'y', 'z']));
    expect([...loadFavoriteIds()].sort()).toEqual(['x', 'y', 'z']);
  });

  it('persists toggle results so a reload restores the same state', () => {
    let ids = loadFavoriteIds();
    ids = toggleFavorite(ids, 'first');
    saveFavoriteIds(ids);
    ids = toggleFavorite(ids, 'second');
    saveFavoriteIds(ids);

    const reloaded = loadFavoriteIds();
    expect([...reloaded].sort()).toEqual(['first', 'second']);
  });

  it('removes ids that get toggled off', () => {
    saveFavoriteIds(new Set(['a', 'b']));
    let ids = loadFavoriteIds();
    ids = toggleFavorite(ids, 'a');
    saveFavoriteIds(ids);

    expect([...loadFavoriteIds()]).toEqual(['b']);
  });

  it('returns an empty set when the stored value is corrupted JSON', () => {
    localStorage.setItem(STORAGE_KEY, '{not valid json');
    expect(loadFavoriteIds().size).toBe(0);
  });

  it('returns an empty set when the stored value is not an array', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ a: true }));
    expect(loadFavoriteIds().size).toBe(0);
  });

  it('drops non-string entries from a corrupted payload', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(['ok', 42, null, 'also-ok']));
    expect([...loadFavoriteIds()].sort()).toEqual(['also-ok', 'ok']);
  });
});
