// Node 24+ carries `localStorage` and `sessionStorage` on `globalThis` itself,
// and without `--localstorage-file` that accessor yields `undefined` or throws.
// Vitest's jsdom environment only copies the window keys the Node global does
// not already have — and its `window` IS `globalThis` — so jsdom's own Storage
// is unreachable and every bare `localStorage.…` in a component test fails.
// CI pins Node 26 while a developer machine on Node 22 has no such global,
// which is why this only ever went red in the pipeline.
//
// Where the environment's Storage is unusable, install an in-memory one.
// Node-environment tests have no
// `window` and are left alone; where jsdom's Storage does work, it is kept.

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    getItem: (key: string) => store.get(String(key)) ?? null,
    setItem: (key: string, value: string) => {
      store.set(String(key), String(value));
    },
    removeItem: (key: string) => {
      store.delete(String(key));
    },
    clear: () => {
      store.clear();
    },
  };
}

function isUsable(key: 'localStorage' | 'sessionStorage'): boolean {
  try {
    // Reading alone is what Node's unconfigured accessor rejects, but a getter
    // handing back a broken object would only surface on first use.
    const storage = globalThis[key] as Storage | undefined;
    if (!storage) return false;
    storage.getItem('__clawstash_storage_probe__');
    return true;
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined') {
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    if (isUsable(key)) continue;
    Object.defineProperty(globalThis, key, {
      value: createMemoryStorage(),
      configurable: true,
      enumerable: true,
      writable: true,
    });
  }
}

// Testing Library waits 1 s for what a test looks for. A screen whose code
// comes in a chunk of its own can take longer while every worker is busy.
if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/react');
  // `findBy…` and `waitFor` answer as soon as something is drawn. Where drawing
  // took longer than 5 ms, React runs its effects (loads, listeners) in a later
  // immediate, and the timer that Testing Library waits for can come before it:
  // the test then went on before the screen had asked for its data. This covers
  // the effects of that drawing, not a further one that they start.
  const immediate = setImmediate;
  configure(({ asyncWrapper }) => ({
    asyncUtilTimeout: 5000,
    asyncWrapper: (work) =>
      asyncWrapper(async () => {
        const result = await work();
        await new Promise((done) => immediate(done));
        return result;
      }),
  }));
}

// Makes this file a module, which `await` above needs.
export {};
