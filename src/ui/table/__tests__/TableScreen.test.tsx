// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiHttpError } from '../../../api';
import type { StashRow } from '../../../types';
import { saveDraft } from '../../../utils/editor-draft';
import App from '../../app/App';
import { dismiss, getNotices } from '../../app/toast';
import { forgetAll, refresh } from '../../app/useLoad';
import { answer, row, rowsUpTo } from './rows';

vi.mock('../../../api', async (original) => ({
  ...(await original<typeof import('../../../api')>()),
  api: Object.fromEntries(
    [
      'adminCheckSession',
      'listStashes',
      'listTokens',
      'getBackupSettings',
      'getBuildVersion',
      'findStashes',
      'getTags',
      'archiveStash',
      'updateStash',
      'deleteStash',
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
/** What the server has. */
let stashes: StashRow[];
const change = (id: string, more: Partial<StashRow>) => {
  stashes = stashes.map((it) => (it.id === id ? { ...it, ...more } : it));
  return stashes.find((it) => it.id === id) as never;
};

const url = () => location.pathname + location.search;
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
const drawn = () => [...document.querySelectorAll<HTMLElement>('[data-row]')];
const names = () => drawn().map((it) => it.querySelector('b')!.textContent);
const line = (n: number) => within(document.querySelector<HTMLElement>(`[data-row="id-${n}"]`)!);
const filter = () => document.querySelector('.tb-lead')!;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const notices = () => Object.values(getNotices()).filter((it) => !!it);
const said = () => notices().map(({ text }) => text);
const lastQuery = () => mocked.findStashes.mock.calls.at(-1)![0];

async function open(address = '/?view=table') {
  history.replaceState(null, '', address);
  render(<App />);
  await waitFor(() => expect(document.querySelector('[data-row], .t-none')).toBeTruthy());
}

beforeEach(() => {
  localStorage.clear();
  forgetAll();
  stashes = rowsUpTo(5);
  vi.stubGlobal('innerWidth', 1440);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  mocked.adminCheckSession.mockResolvedValue({ authenticated: true, authRequired: false } as never);
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 5 } as never);
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.getBackupSettings.mockResolvedValue({ unhealthy: false } as never);
  mocked.getBuildVersion.mockResolvedValue({ update_available: false, latest: null } as never);
  mocked.getTags.mockResolvedValue([
    { tag: 'infra', count: 5 },
    { tag: 'caddy', count: 1 },
  ]);
  mocked.findStashes.mockImplementation(async (query = {}) => answer(stashes, query));
  mocked.archiveStash.mockImplementation(async (id, archived) => change(id, { archived }));
  mocked.updateStash.mockImplementation(async (id, { tags }) => change(id, { tags }));
  mocked.deleteStash.mockImplementation(async (id) => {
    stashes = stashes.filter((it) => it.id !== id);
  });
});
afterEach(() => {
  cleanup();
  notices().forEach(({ id }) => dismiss(id));
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('a row', () => {
  it('shows old and new values and opens where they changed', async () => {
    const values = [{ label: 'Memory', old: '2 GB', now: '4 GB' }];
    const changed = { kind: 'changed', values, more: 0, file: 'notes.md', line: 12 };
    const belongs = { id: 'id-1', sign: 'Service 1', why: 'both on caddy' };
    stashes[0] = { ...stashes[0]!, change: changed as never, belongs };
    await open();
    const link = line(5).getByRole('link', { name: 'Service 5' });
    expect(link.getAttribute('href')).toBe('/stash/id-5?file=notes.md&line=12');
    const says = document.querySelector('[data-row="id-5"] .tb-says')!;
    expect(says.textContent).toBe('Memorywas 2 GBnow 4 GB');
    const reason = line(5).getByRole('link', { name: /both on caddy/ });
    expect(reason.getAttribute('href')).toBe('/stash/id-1');
    fireEvent.click(reason);
    expect(url()).toBe('/stash/id-1');
  });
});

describe('a text from right to left', () => {
  /** What the browser takes for the direction: the words outside of what is isolated. */
  const counts = (element: Element) => {
    const copy = element.cloneNode(true) as Element;
    copy.querySelectorAll('bdi').forEach((it) => it.remove());
    return copy.textContent;
  };

  it.each([1440, 375])('keeps its beginning when it is cut, at %s px', async (width) => {
    vi.stubGlobal('innerWidth', width);
    const change = { kind: 'new', values: [], more: 0 } as never;
    stashes[0] = { ...stashes[0]!, sign: 'خادم', state: 'يعمل منذ March', change };
    await open();
    const cells = drawn()[0]!.querySelectorAll('b, .tb-says > a, .tb-item-says');
    expect([...cells].map((it) => it.getAttribute('dir'))).toEqual(['auto', 'auto']);
    expect([...cells].map(counts)).toEqual(['خادم', 'يعمل منذ March']);
  });
});

describe('marks', () => {
  it('tells what ended, was put away or not saved', async () => {
    stashes[1] = row(4, { ended: true });
    stashes[2] = row(3, { archived: true, ended: true });
    const draft = { name: '', description: '', tags: [], metadata: [], files: [] };
    saveDraft('id-5', { ...draft, savedAt: Date.now(), baseVersion: 1 });
    localStorage.setItem('clawstash_favorite_stashes', '["id-2","id-3","id-4","id-5"]');
    await open('/?view=table&only=fav');
    const marks = (n: number) => document.querySelector(`[data-row="id-${n}"] em`)?.textContent;
    expect([5, 4, 3, 2].map(marks)).toEqual(['unsaved', 'ended', 'archived', undefined]);
  });
});

describe('order and filter', () => {
  it('sorts by the heads and keeps that in the address', async () => {
    await open();
    const head = (name: string) => screen.getByRole('columnheader', { name });
    expect(head('Updated').getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(button('Size'));
    expect(url()).toBe('/?view=table&sort=size&dir=desc');
    await waitFor(() => expect(lastQuery()).toMatchObject({ sort: 'size', dir: 'desc' }));
    fireEvent.click(button('Size'));
    expect(url()).toBe('/?view=table&sort=size&dir=asc');
    expect(head('Size').getAttribute('aria-sort')).toBe('ascending');
    expect(head('Updated').getAttribute('aria-sort')).toBe('none');
    expect(localStorage.getItem('clawstash_sort')).toBe('{"sort":"size","dir":"asc"}');
  });

  it('filters by a tag that was typed, and × shows all again', async () => {
    stashes[1] = row(4, { tags: ['caddy'] });
    await open();
    expect(filter().textContent).toBe('All5');
    fireEvent.click(filter());
    const field = await screen.findByLabelText('Find a tag');
    await screen.findByRole('menuitemradio', { name: /caddy/ });
    fireEvent.change(field, { target: { value: 'cad' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(url()).toBe('/?view=table&tag=caddy');
    await waitFor(() => expect(names()).toEqual(['Service 4']));
    expect(filter().textContent).toBe('caddy1');
    fireEvent.click(button('Show all'));
    await waitFor(() => expect(names()).toHaveLength(5));
    expect(url()).toBe('/?view=table');
  });

  it('asks for the favorites of this browser', async () => {
    localStorage.setItem('clawstash_favorite_stashes', '["id-2","id-4"]');
    await open('/?view=table&only=fav');
    expect(names()).toEqual(['Service 4', 'Service 2']);
    expect(line(4).getByRole('button', { name: 'Remove from favorites' })).toBeTruthy();
  });

  it('keeps the filter while the map is shown', async () => {
    await open('/?view=table&tag=infra');
    fireEvent.click(button('Map'));
    await screen.findByRole('heading', { level: 1, name: 'Map' });
    expect(url()).toContain('tag=infra');
  });
});

describe('selection', () => {
  const pick = (...rows: number[]) =>
    rows.forEach((n) => fireEvent.click(line(n).getByRole('checkbox')));

  it('archives several, with a way back', async () => {
    await open();
    pick(5, 3);
    expect(screen.getByText('2 selected')).toBeTruthy();
    fireEvent.click(button('Archive'));
    await waitFor(() => expect(names()).toEqual(['Service 4', 'Service 2', 'Service 1']));
    expect(filter().textContent).toBe('All3');
    expect(said()).toEqual(['Archived 2 stashes']);
    fireEvent.click(button('Undo'));
    await waitFor(() => expect(names()).toHaveLength(5));
    expect(names()[0]).toBe('Service 5');
  });

  it('says how many failed and keeps those selected', async () => {
    const full = new Error('disk is full');
    mocked.archiveStash.mockImplementation(async (id, archived) => {
      if (id === 'id-3') throw full;
      return change(id, { archived });
    });
    await open();
    pick(5, 4, 3);
    fireEvent.click(button('Archive'));
    await screen.findByText('1 selected');
    expect(said()).toContain('1 of 3 not archived: disk is full');
    // The notice goes once that one works after all.
    expect(getNotices().error?.of).toEqual([full]);
    expect(said()).toContain('Archived 2 stashes');
    expect(line(3).getByRole('checkbox').getAttribute('aria-checked')).toBe('true');
  });

  it('lets go of a stash that somebody else deleted, once the list knows it', async () => {
    await open();
    pick(4, 2);
    stashes = stashes.filter(({ id }) => id !== 'id-4');
    act(() => refresh('table/'));
    await screen.findByText('1 selected');
    stashes = stashes.filter(({ id }) => id !== 'id-2');
    act(() => refresh('table/'));
    await waitFor(() => expect(document.querySelector('.tb-bar')).toBeNull());
    expect(names()).toEqual(['Service 5', 'Service 3', 'Service 1']);
  });

  it.each(['Archive', 'Tag'])('%s lets go of one that is not found', async (what) => {
    const lost = () => Promise.reject(new ApiHttpError('Stash not found', 404));
    stashes = rowsUpTo(320);
    await open();
    pick(320, 319);
    // Deleted, and the list is too long to be here as a whole.
    stashes = stashes.filter(({ id }) => id !== 'id-319');
    mocked.archiveStash.mockImplementation(async (id, archived) =>
      id === 'id-319' ? lost() : change(id, { archived }),
    );
    fireEvent.click(button(what));
    if (what === 'Tag') fireEvent.click(await screen.findByText('caddy'));
    await waitFor(() => expect(document.querySelector('.tb-bar, .tb-count')).toBeNull());
    expect(said().join()).toContain(what === 'Tag' ? 'not tagged caddy' : '1 of 2 not archived');
    expect(names()).not.toContain('Service 319');
  });

  it('adds a new tag to what an agent wrote meanwhile, and takes only that one back', async () => {
    await open();
    pick(5);
    change('id-5', { tags: ['infra', 'by-agent'] });
    fireEvent.click(button('Tag'));
    const field = await screen.findByLabelText('Find a tag');
    await screen.findByText('caddy');
    fireEvent.change(field, { target: { value: 'To Check' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(said()).toEqual(['Tagged Service 5 with to-check']));
    expect(stashes[0]!.tags).toEqual(['infra', 'by-agent', 'to-check']);
    fireEvent.click(button('Undo'));
    await waitFor(() => expect(stashes[0]!.tags).toEqual(['infra', 'by-agent']));
  });

  it('deletes on the second click only', async () => {
    await open();
    pick(5, 4);
    fireEvent.click(button('Delete'));
    expect(mocked.deleteStash).not.toHaveBeenCalled();
    fireEvent.click(button('Click again to delete'));
    await waitFor(() => expect(names()).toEqual(['Service 3', 'Service 2', 'Service 1']));
    expect(said()).toEqual(['Deleted 2 stashes']);
  });

  it('takes all of them, also those not loaded yet', async () => {
    stashes = rowsUpTo(320);
    await open();
    expect(drawn().length).toBeLessThan(100);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    await screen.findByText('320 selected');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.queryByText('320 selected')).toBeNull();
  });
});

describe('files', () => {
  const drag = (type: string) =>
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      dataTransfer: { types: ['Files'], files: [new File(['# Note'], 'note.md')], dropEffect: '' },
    });

  it('begin a new stash where the list is, not on the row above it', async () => {
    await open();
    fireEvent(filter(), drag('dragover'));
    expect(screen.queryByText('New stash from these files')).toBeNull();
    fireEvent(drawn()[0]!, drag('dragover'));
    expect(screen.getByText('New stash from these files')).toBeTruthy();
    fireEvent(drawn()[0]!, drag('dragleave'));
    expect(screen.queryByText('New stash from these files')).toBeNull();
    fireEvent(drawn()[0]!, drag('drop'));
    await waitFor(() => expect(url()).toBe('/new?as=file'));
  });
});

describe('keyboard', () => {
  const at = () => document.activeElement!.closest<HTMLElement>('[data-row]')?.dataset.row;

  it('is one Tab stop; arrows walk, Space selects, Escape ends it', async () => {
    await open();
    const stops = document.querySelectorAll<HTMLElement>(
      'tbody :is(a, button):not([tabindex="-1"])',
    );
    expect(stops).toHaveLength(1);
    act(() => stops[0]!.focus());
    press('ArrowDown');
    expect(at()).toBe('id-4');
    press(' ');
    press('End');
    expect(at()).toBe('id-1');
    press(' ');
    expect(screen.getByText('2 selected')).toBeTruthy();
    press('Escape');
    expect(screen.queryByText('2 selected')).toBeNull();
    expect(at()).toBe('id-1');
    press('Home');
    expect(at()).toBe('id-5');
    press('ArrowRight');
    expect(document.activeElement!.getAttribute('aria-label')).toBe('More');
    expect(url()).toBe('/?view=table');
  });

  it('stays in the list when its row goes', async () => {
    await open();
    act(() => line(4).getByRole('link', { name: 'Service 4' }).focus());
    press(' ');
    fireEvent.click(button('Archive'));
    await waitFor(() => expect(at()).toBe('id-3'));
  });
});

describe('states', () => {
  it('offers a new stash in an empty store', async () => {
    stashes = [];
    await open();
    expect(screen.getByText('No stashes yet')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'New stash' }).length).toBeGreaterThan(0);
  });

  it('leads out of a filter without a hit', async () => {
    await open('/?view=table&only=archived');
    expect(screen.getByText('Nothing here')).toBeTruthy();
    fireEvent.click(within(document.querySelector<HTMLElement>('.t-none')!).getByText('Show all'));
    await waitFor(() => expect(names()).toHaveLength(5));
  });

  it('shows no rows of another filter when the right ones do not come', async () => {
    await open();
    mocked.findStashes.mockRejectedValue(new Error('No connection'));
    fireEvent.click(filter());
    fireEvent.click(await screen.findByText('Ended'));
    await screen.findByText('No connection', { selector: '.t-none *' });
    expect(drawn()).toHaveLength(0);
    expect(filter().textContent).toBe('Ended');
    mocked.findStashes.mockImplementation(async (query = {}) => answer(stashes, query));
    change('id-2', { ended: true });
    fireEvent.click(button('Try again'));
    await waitFor(() => expect(names()).toEqual(['Service 2']));
  });

  it('is a list with everything in the menu on the phone', async () => {
    vi.stubGlobal('innerWidth', 375);
    await open();
    expect(screen.queryByRole('grid')).toBeNull();
    fireEvent.click(line(5).getByRole('button', { name: 'More' }));
    fireEvent.click(await screen.findByText('Add to favorites'));
    expect(localStorage.getItem('clawstash_favorite_stashes')).toContain('id-5');
  });
});
