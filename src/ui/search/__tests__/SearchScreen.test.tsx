// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import type { SearchResponse } from '../../../types';
import App from '../../app/App';
import { forgetAll } from '../../app/useLoad';
import { answer, answerRow, hit, hits, stash } from './store';

vi.mock('../../../api', async (original) => ({
  ...(await original<typeof import('../../../api')>()),
  api: Object.fromEntries(
    [
      'adminCheckSession',
      'listStashes',
      'listTokens',
      'getBackupSettings',
      'getBuildVersion',
      'searchStashes',
      'getStash',
      'getRelated',
    ].map((name) => [name, vi.fn()]),
  ),
}));
vi.mock('../../stash/StashScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { StashScreen: () => <Screen title="A stash">{null}</Screen> };
});
vi.mock('../../map/MapScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { MapScreen: () => <Screen title="Map">{null}</Screen> };
});

const mocked = vi.mocked(api);
type Ask = (search: string, page: number) => SearchResponse | Promise<SearchResponse>;
const server = (ask: Ask) =>
  mocked.searchStashes.mockImplementation(async (search, query) => ask(search, query?.page ?? 1));

/** What waits for the end of the list to come into view. */
let watching: (() => void)[] = [];
const reachEnd = () => act(async () => watching.at(-1)?.());

const url = () => decodeURIComponent(location.pathname + location.search);
const field = () => screen.getByRole<HTMLInputElement>('searchbox');
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const press = (key: string, at: Element = field()) => fireEvent.keyDown(at, { key });
const rows = () => [...document.querySelectorAll<HTMLElement>('.sr-row')];
const ids = () => rows().map((row) => row.dataset.key!.replace('hit ', ''));
const chosen = () => document.querySelector<HTMLElement>('.sr-row.on, .sr-answer.on')?.dataset.key;
const place = () => document.querySelector<HTMLElement>('.sr-place.on')?.title;
const count = () => document.querySelector('.sr-count')?.textContent;
const asked = () => mocked.searchStashes.mock.calls.map(([search]) => search);
const pause = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));

async function open(address = '/search?q=caddy') {
  history.replaceState(null, '', address);
  render(<App />);
  await waitFor(() => expect(document.querySelector('.sr-screen, main')).toBeTruthy());
}
async function openHits() {
  await open();
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  forgetAll();
  watching = [];
  vi.stubGlobal('innerWidth', 1440);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
        watching.push(() => tell([{ isIntersecting: true }]));
      }
      observe() {}
      disconnect() {}
    },
  );
  mocked.adminCheckSession.mockResolvedValue({ authenticated: true, authRequired: false } as never);
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 5 } as never);
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.getBackupSettings.mockResolvedValue({ unhealthy: false } as never);
  mocked.getBuildVersion.mockResolvedValue({ update_available: false, latest: null } as never);
  mocked.getStash.mockImplementation(async (id) => stash(id));
  mocked.getRelated.mockResolvedValue({
    related: [],
    total: 0,
    belongs: null,
    changed: null,
    ready: true,
  });
  server(() => answer(hits(1, 3), { rows: [answerRow('a9')] }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('has a space between the parts of a name, for who hears it', async () => {
  server(() => answer([hit('a1', { name: 'Zproxy — Caddy', sign: 'Zproxy' })]));
  mocked.getStash.mockImplementation(async (id) => ({ ...stash(id), name: 'Zproxy — Caddy' }));
  await openHits();
  expect(rows()[0]!.textContent).toMatch(/^Zproxy\sCaddy/);
  await waitFor(() =>
    expect(document.querySelector('.sr-title')?.textContent).toMatch(/^Zproxy\sCaddy/),
  );
});

describe('while one types', () => {
  it('shows the answer first, then the hits, and asks once for a fast word', async () => {
    await open('/');
    for (const text of ['c', 'ca', 'cad', 'cadd', 'caddy']) type(text);
    await waitFor(() => expect(asked()).toContain('caddy'));
    await waitFor(() => expect(count()).toBe('3 stashes'));
    expect(asked().length).toBeLessThanOrEqual(2);
    const first = document.querySelector('.sr-answer')!;
    expect(first.textContent).toContain('caddy2.10.0 2.11.1');
    expect(first.compareDocumentPosition(rows()[0]!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(rows()[0]!.textContent).toContain('the caddy line');
  });

  it('never lets a late answer replace a newer one', async () => {
    const late: Record<string, (value: SearchResponse) => void> = {};
    server((search) => new Promise((done) => void (late[search] = done)));
    await open('/search?q=ca');
    await waitFor(() => expect(late['ca']).toBeTruthy());
    type('caddy');
    await waitFor(() => expect(late['caddy']).toBeTruthy());
    await act(async () => late['caddy']!(answer([hit('b2')])));
    expect(ids()).toEqual(['b2']);
    await act(async () => late['ca']!(answer(hits(1, 9))));
    await pause(20);
    expect(ids()).toEqual(['b2']);
    expect(count()).toBe('1 stash');
  });

  it('keeps the hits until the next ones are there', async () => {
    await openHits();
    server(() => new Promise(() => {}));
    type('caddy x');
    await waitFor(() => expect(asked()).toContain('caddy x'));
    expect(ids()).toEqual(['a1', 'a2', 'a3']);
    expect(document.querySelector('.sr-list')!.getAttribute('aria-busy')).toBe('true');
  });

  it('says that it failed, keeps the hits and tries again', async () => {
    await openHits();
    server(() => Promise.reject(new Error('no answer')));
    type('caddy x');
    const again = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByText('Search failed')).toBeTruthy();
    expect(ids()).toEqual(['a1', 'a2', 'a3']);
    server(() => answer([hit('b1')]));
    fireEvent.click(again);
    await waitFor(() => expect(ids()).toEqual(['b1']));
    expect(screen.queryByText('Search failed')).toBeNull();
  });
});

describe('what it says', () => {
  it('when no stash has all words', async () => {
    server(() => answer(hits(1, 2), { match: 'any' }));
    await openHits();
    expect(count()).toBe('2 stashes none with all words');
  });

  it('when there is nothing, and when there was no word', async () => {
    server((search) => answer([], { match: search === '"' ? undefined : 'any' }));
    await open('/search?q=caddy');
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Nothing for “caddy”' })).toBeTruthy(),
    );
    type('"');
    await screen.findByText('No word to search for');
  });

  it('when the search is longer than the server takes', async () => {
    server(() => answer([], { match: undefined }));
    await open(`/search?q=${'word+'.repeat(60)}`);
    await screen.findByText('Too long: at most 50 words');
    type('x'.repeat(2001));
    await screen.findByText('Too long: at most 2,000 characters');
  });

  it('puts ended and archived ones behind the others', async () => {
    server(() => answer([hit('a1', { ended: true }), hit('a2'), hit('a3', { archived: true })]));
    await openHits();
    expect(ids()).toEqual(['a2', 'a1', 'a3']);
    expect(document.querySelector('.sr-group')!.textContent).toBe('Ended 2');
    expect(rows().map((row) => row.classList.contains('off'))).toEqual([false, true, true]);
    expect(chosen()).toBe('hit a2');
  });

  it('shows stored text as text', async () => {
    const text = 'caddy <img src=x onerror=alert(1)> <script>x</script>';
    server(() => answer([hit('a1', { places: [{ file: 'a.txt', line: 1, text }] })]));
    await openHits();
    expect(rows()[0]!.textContent).toContain(text);
    expect(document.querySelector('.sr-list img, .sr-list script')).toBeNull();
    expect(rows()[0]!.querySelector('mark')!.textContent).toBe('caddy');
  });

  it('asks for one tag and gives all back', async () => {
    await openHits();
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /proxy/ }));
    await waitFor(() =>
      expect(mocked.searchStashes.mock.lastCall![1]).toMatchObject({ tag: 'proxy' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the tag filter proxy' }));
    await screen.findByRole('button', { name: 'Tag' });
  });
});

describe('more than one page', () => {
  const total = 100;
  const page = (n: number) => answer(hits(n * 40 - 39, Math.min(total, n * 40)), { total });

  it('loads on, none twice and none lost', async () => {
    server((_, n) => page(n));
    await openHits();
    expect(ids()).toHaveLength(40);
    await reachEnd();
    await waitFor(() => expect(ids()).toHaveLength(80));
    await reachEnd();
    await waitFor(() => expect(ids()).toEqual(hits(1, total).map(({ id }) => id)));
    expect(document.querySelector('.sr-more')).toBeNull();
  });

  it('starts again when a hit moved over the edge of a page meanwhile', async () => {
    server((_, n) => {
      const { limit } = mocked.searchStashes.mock.lastCall![1]!;
      if (limit! > 40) return answer(hits(1, 60), { total: 60 });
      return answer(n === 1 ? hits(1, 40) : hits(40, 59), { total: 60 });
    });
    await openHits();
    await reachEnd();
    await waitFor(() => expect(ids()).toEqual(hits(1, 60).map(({ id }) => id)));
  });

  it('keeps the hits when the next page fails', async () => {
    server((_, n) => (n === 1 ? page(1) : Promise.reject(new Error('gone'))));
    await openHits();
    await reachEnd();
    const again = await screen.findByRole('button', { name: 'Try again' });
    expect(ids()).toHaveLength(40);
    server((_, n) => page(n));
    fireEvent.click(again);
    await waitFor(() => expect(ids()).toHaveLength(80));
  });
});

describe('the keyboard', () => {
  it('walks from the field, over hits and answers, and opens the place', async () => {
    await openHits();
    field().focus();
    expect(chosen()).toBe('hit a1');
    press('ArrowDown');
    expect(chosen()).toBe('hit a2');
    press('ArrowUp');
    press('ArrowUp');
    expect(chosen()).toBe('answer 0');
    press('ArrowUp');
    expect(chosen()).toBe('answer 0');
    expect(document.activeElement).toBe(field());
    press('Enter');
    await waitFor(() => expect(url()).toBe('/stash/a9?file=a.md&line=5'));
  });

  it('opens what comes when Enter was faster than the answer', async () => {
    await openHits();
    server(() => answer([hit('b7')]));
    field().focus();
    type('caddy b');
    press('Enter');
    await waitFor(() => expect(url()).toBe('/stash/b7?file=a.md&line=3'));
  });

  it('goes from place to place, and Back finds the same one', async () => {
    await openHits();
    press('ArrowDown');
    await waitFor(() => expect(document.querySelectorAll('.sr-place')).toHaveLength(4));
    expect(place()).toBe('a.md:3');
    const row = rows()[1]!;
    row.focus();
    press('ArrowRight', row);
    press('ArrowRight', row);
    expect(place()).toBe('b.txt:2');
    fireEvent.click(row);
    await waitFor(() => expect(url()).toBe('/stash/a2?file=b.txt&line=2'));
    act(() => history.back());
    await waitFor(() => expect(url()).toBe('/search?q=caddy'));
    await waitFor(() => expect(place()).toBe('b.txt:2'));
    expect(chosen()).toBe('hit a2');
    await waitFor(() => expect(document.activeElement).toBe(rows()[1]));
    expect(field().value).toBe('caddy');
  });
});

describe('the pointer', () => {
  it('chooses with the first click and opens with the second', async () => {
    await openHits();
    fireEvent.click(rows()[2]!);
    expect(url()).toBe('/search?q=caddy');
    expect(chosen()).toBe('hit a3');
    fireEvent.click(rows()[2]!);
    await waitFor(() => expect(url()).toBe('/stash/a3?file=a.md&line=3'));
    expect(localStorage.getItem('clawstash_recent_searches')).toContain('caddy');
  });

  it('opens at once on the phone, which has no text beside the list', async () => {
    vi.stubGlobal('innerWidth', 375);
    await openHits();
    expect(chosen()).toBeUndefined();
    expect(mocked.getStash).not.toHaveBeenCalled();
    fireEvent.click(rows()[2]!);
    await waitFor(() => expect(url()).toBe('/stash/a3?file=a.md&line=3'));
  });
});

describe('the empty field', () => {
  it('shows what was searched and read lately', async () => {
    localStorage.setItem('clawstash_recent_searches', '["caddy"]');
    localStorage.setItem('clawstash_recent_views', '[{"id":"a1","title":"Proxy"}]');
    await open('/search');
    expect((await screen.findByRole('link', { name: 'Proxy' })).getAttribute('href')).toBe(
      '/stash/a1',
    );
    field().focus();
    press('ArrowDown');
    press('Enter');
    await waitFor(() => expect(url()).toBe('/search?q=caddy'));
    expect(field().value).toBe('caddy');
    type('');
  });

  it('forgets the searches', async () => {
    localStorage.setItem('clawstash_recent_searches', '["caddy"]');
    await open('/search');
    fireEvent.click(await screen.findByRole('button', { name: 'Clear recent searches' }));
    expect(screen.queryByRole('link', { name: 'caddy' })).toBeNull();
    expect(localStorage.getItem('clawstash_recent_searches')).toBeNull();
  });
});
