// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiHttpError } from '../../../api';
import type { StashContext, Tie } from '../../../knowledge-types';
import type { Stash } from '../../../types';
import { loadRecentViews, recordRecentView } from '../../../utils/recent-views';
import App from '../../app/App';
import { dismiss, fail, getNotices } from '../../app/toast';
import { forgetAll, refresh } from '../../app/useLoad';
import type { Book } from '../layout';
import { dropPlace, placeOf } from '../place';
import { getHere } from '../../app/nav';
import { back, go, to } from '../../app/useRoute';
import { pageView, saveStash } from '../useStash';

vi.mock('../../../api', async (original) => {
  const real = await original<typeof import('../../../api')>();
  return {
    ...real,
    api: Object.fromEntries(Object.keys(real.api).map((name) => [name, vi.fn()])),
  };
});
vi.mock('../../edit/EditScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { EditScreen: () => <Screen title="Edit">{null}</Screen> };
});
vi.mock('../../map/MapScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { MapScreen: () => <Screen title="Map">{null}</Screen> };
});
vi.mock('../../settings/SettingsScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { SettingsScreen: () => <Screen title="Settings">{null}</Screen> };
});
// jsdom has no layout: three pages whatever the text. What goes where is tested in `pack.test.ts`.
const laidOut = vi.hoisted(() => vi.fn());
vi.mock('../layout', async (original) => {
  const real = await original<typeof import('../layout')>();
  const book: Book = { mode: 'pages', pages: 3, turn: 1000, slow: false };
  return { ...real, layOut: laidOut.mockImplementation(() => book) };
});

const ID = '11111111-1111-4111-8111-111111111111';
const mocked = vi.mocked(api);
let stash: Stash;
let watched: [Element, () => void][] = [];
/** What a browser does when the size of a box has changed. */
const resized = (selector: string) =>
  act(() => watched.filter(([it]) => it.matches(selector)).forEach(([, tell]) => tell()));
let context: StashContext;

const file = (filename: string, content: string) => ({
  id: filename,
  stash_id: ID,
  filename,
  content,
  language: '',
  sort_order: 0,
  attachment: false,
  encoding: 'utf8' as const,
  updated_at: '',
});
const tie = (id: string, more: Partial<Tie> = {}): Tie => ({
  id,
  name: `The ${id}`,
  sign: id,
  why: 'both on caddy',
  weight: 0.5,
  by: 'text',
  ended: false,
  state: '',
  updated: '2026-12-01T00:00:00.000Z',
  changed: false,
  ...more,
});

const url = () => location.pathname + location.search;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const item = (name: string | RegExp) => screen.getByRole('menuitem', { name });
const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
const pager = () => screen.queryByRole('status', { name: /^Page/ })?.textContent;
const band = () => screen.queryByRole('navigation', { name: 'Belongs together' });
/** What stands in the row of the tabs. */
const row = () => within(screen.getByRole('navigation', { name: 'Stash' }));
const list = () => screen.queryByRole('navigation', { name: 'Files' });
/** The file in front, in the list or in the row of the tabs. */
const front = () =>
  document.querySelector(
    ':is(.sp-list-item > span, .sp-chip):is([aria-current], [aria-current] > *)',
  )?.textContent;
/** The files on the page now. */
const mounted = () =>
  [...document.querySelectorAll<HTMLElement>('.sp-file')].map((it) => it.dataset.file);
/** Opens the menu of the contents and names what it lists. */
const sections = () => {
  fireEvent.click(document.querySelector('.sp-where')!);
  return screen.getAllByRole('menuitemradio').map((it) => it.getAttribute('title'));
};
const pick = (name: string) =>
  fireEvent.click(screen.getAllByRole('menuitemradio').find((it) => it.title === name)!);
const inList = (name: RegExp) => within(list()!).getByRole('button', { name });
const copied = () => vi.mocked(navigator.clipboard.writeText).mock.lastCall?.[0];

async function open(address = `/stash/${ID}`) {
  history.replaceState(null, '', address);
  render(<App />);
  await screen.findByRole('navigation', { name: 'Stash' });
  await waitFor(() => expect(document.querySelector('.sp-file .in, .t-none')).toBeTruthy());
}
/** The answer of the server when the stash cannot be shown. */
async function openWith(error: Error, id = ID) {
  mocked.getStash.mockRejectedValue(error);
  history.replaceState(null, '', `/stash/${id}`);
  render(<App />);
  await waitFor(() => expect(document.querySelector('.t-none[role=alert]')).toBeTruthy());
  return document.querySelector<HTMLElement>('.t-none[role=alert]')!;
}

beforeEach(() => {
  pageView.set('auto');
  localStorage.clear();
  sessionStorage.clear();
  forgetAll();
  dropPlace(ID);
  stash = {
    id: ID,
    name: 'caddy — reverse proxy',
    description: 'How it is set up',
    tags: [],
    metadata: {},
    version: 7,
    archived: false,
    backup_enabled: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-02T00:00:00.000Z',
    state: 'Runs 2.1 on 192.0.2.10',
    files: [
      file(
        'caddy.md',
        '# Caddy\n\nIn front of all.\n\n## Ports\n\n80 and 443\n\n## Hosts\n\nOne.\n',
      ),
      file('Caddyfile', 'example.com {\n  respond ok\n}\n'),
    ],
  };
  context = {
    ready: true,
    related: [
      tie('keycloak', { changed: true }),
      tie('nginx', { ended: true, why: 'named here' }),
      tie('proxy', { why: 'part of' }),
    ],
    total: 12,
    belongs: { id: 'proxy', sign: 'proxy', why: 'names this one' },
    changed: null,
  };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private tell: () => void) {}
      observe(element: Element) {
        watched.push([element, this.tell]);
      }
      disconnect() {
        watched = watched.filter(([, tell]) => tell !== this.tell);
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1384);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(476);
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  window.innerWidth = 1440;
  mocked.adminCheckSession.mockResolvedValue({ authenticated: true, authRequired: false } as never);
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 48 } as never);
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.getBackupSettings.mockResolvedValue({ unhealthy: false } as never);
  mocked.getBuildVersion.mockResolvedValue({ update_available: false, latest: null } as never);
  mocked.getStash.mockImplementation(async () => structuredClone(stash));
  mocked.getRelated.mockImplementation(async () => structuredClone(context));
  mocked.getBackupStatus.mockResolvedValue({ configured: false, states: [] } as never);
  mocked.getSeen.mockResolvedValue({ since: null } as never);
  mocked.getVersions.mockResolvedValue([]);
  mocked.getVersion.mockRejectedValue(new ApiHttpError('Version not found', 404));
  mocked.getAccessLog.mockResolvedValue([]);
  mocked.findStashes.mockResolvedValue({ stashes: [], total: 0 } as never);
  mocked.archiveStash.mockImplementation(async (_, archived) => {
    stash = { ...stash, archived };
    return structuredClone(stash);
  });
  mocked.updateStash.mockImplementation(async (_, input) => {
    stash = { ...stash, ...input } as Stash;
    return structuredClone(stash);
  });
});
afterEach(() => {
  cleanup();
  Object.values(getNotices()).forEach((it) => it && dismiss(it.id));
  window.innerWidth = 1024;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('the head', () => {
  it('says what it is and what is true now', async () => {
    await open();
    expect(document.title).toContain('caddy — reverse proxy');
    const name = screen.getByTitle(/Click to copy the name/);
    expect([...name.children].map((it) => it.textContent)).toEqual(['caddy', 'reverse proxy']);
    expect(name.textContent).toBe('caddy reverse proxy');
    expect(screen.getByText('Runs 2.1 on 192.0.2.10')).toBeTruthy();
    expect(loadRecentViews()[0]).toEqual({ id: ID, title: stash.name });
  });

  it('says that a stash has ended and leads to the one after it', async () => {
    stash.archived = true;
    await open();
    expect(screen.getByText('Archived')).toBeTruthy();
    cleanup();
    forgetAll();
    context.related.push(tie('traefik', { by: 'agent', why: 'replaced by' }));
    await open();
    const next = await screen.findByRole('link', { name: 'Replaced by traefik' });
    expect(next.getAttribute('href')).toBe('/stash/traefik');
  });

  it('copies what is asked for', async () => {
    await open();
    fireEvent.click(button('Copy'));
    expect(copied()).toBe(stash.files[0].content);
    const take = async (name: RegExp) => {
      fireEvent.click(button('More to copy'));
      fireEvent.click(await screen.findByRole('menuitem', { name }));
      return copied();
    };
    expect(await take(/^Copy whole stash/)).toContain('example.com {');
    expect(await take(/^Copy ID/)).toBe(ID);
    expect(await take(/^Copy link/)).toBe(`${location.origin}/stash/${ID}`);
    expect(await take(/^Copy raw link/)).toMatch(/\/files\/caddy\.md\/raw$/);
    expect(await take(/^Copy cURL/)).toMatch(/^curl /);
    expect(await take(/^Copy for agent/)).toContain(ID);
  });

  it('archives with a way back', async () => {
    await open();
    press('a');
    await screen.findByText('Archived', { selector: '.sp-badge' });
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(mocked.archiveStash).toHaveBeenLastCalledWith(ID, false));
    await waitFor(() => expect(document.querySelector('.sp-badge')).toBeNull());
  });

  it('says of archiving the same words as the table', async () => {
    stash.archived = true;
    await open();
    fireEvent.click(button('More'));
    fireEvent.click(item(/^Unarchive/));
    expect(await screen.findByText('Unarchived')).toBeTruthy();
  });

  describe('goes back after deleting', () => {
    const OTHER = '22222222-2222-4222-8222-222222222222';
    const step = async (route: Parameters<typeof go>[0]) => {
      act(() => go(route));
      await waitFor(() => expect(getHere().route).toEqual(route));
      if (route.screen === 'stash') await screen.findByRole('navigation', { name: 'Stash' });
    };
    const removeIt = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'More' }));
      fireEvent.click(item('Delete'));
      fireEvent.click(item(/again/));
      await waitFor(() => expect(mocked.deleteStash).toHaveBeenCalledWith(ID));
      mocked.getStash.mockClear();
    };
    beforeEach(() => {
      mocked.getStash.mockImplementation(async (id) => {
        if (mocked.deleteStash.mock.calls.some(([gone]) => gone === id)) {
          throw new ApiHttpError('Stash not found', 404);
        }
        return { ...structuredClone(stash), id };
      });
    });

    it.each([
      ['the list it was opened from', [to.start({ view: 'map', tag: 'infra' })]],
      ['the search', [to.start(), to.search('caddy')]],
      ['the stash it was opened from', [to.start(), to.stash(OTHER)]],
    ])('to %s', async (_, way) => {
      history.replaceState(null, '', '/settings');
      render(<App />);
      await waitFor(() => expect(getHere().route.screen).toBe('settings'));
      for (const route of way) await step(route);
      const { length } = history;
      act(() => go(to.stash(ID), { hit: true }));
      await screen.findByRole('navigation', { name: 'Stash' });
      await removeIt();
      await waitFor(() => expect(getHere().route).toEqual(way.at(-1)));
      expect(getHere().how).toBe('back');
      expect(history.length).toBe(length + 1);
      expect(mocked.getStash).not.toHaveBeenCalledWith(ID);
      // Forward finds out that it is gone, however soon.
      await act(async () => void setTimeout(() => history.forward()));
      expect(await screen.findByText(/There is no stash with this ID/)).toBeTruthy();
    });

    it('past what else of it lies in between', async () => {
      history.replaceState(null, '', '/?tag=infra');
      render(<App />);
      await waitFor(() => expect(getHere().route).toMatchObject({ tag: 'infra' }));
      await step(to.stash(ID));
      await step(to.edit(ID));
      await step(to.stash(ID, { file: 'Caddyfile', line: 2 }));
      mocked.getRelated.mockClear();
      // Long enough for every kept answer to be asked for again.
      const later = Date.now() + 60_000;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => later);
      await removeIt();
      await waitFor(() => expect(url()).toBe('/?tag=infra'));
      await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
      clock.mockRestore();
      expect(mocked.getStash).not.toHaveBeenCalled();
      expect(mocked.getRelated).not.toHaveBeenCalled();
    });

    it('one step when Back was pressed as the answer came', async () => {
      history.replaceState(null, '', '/settings');
      render(<App />);
      await waitFor(() => expect(getHere().route.screen).toBe('settings'));
      await step(to.start({ tag: 'infra' }));
      await step(to.stash(ID));
      let done = () => {};
      mocked.deleteStash.mockReturnValueOnce(new Promise<void>((resolve) => (done = resolve)));
      await removeIt();
      act(() => {
        back();
        done();
      });
      expect(await screen.findByText(/^Deleted caddy/)).toBeTruthy();
      await act(async () => void (await new Promise((passed) => setTimeout(passed, 100))));
      expect(url()).toBe('/?tag=infra');
    });

    it('not when the reader has gone on meanwhile', async () => {
      await open();
      let done = () => {};
      mocked.deleteStash.mockReturnValueOnce(new Promise<void>((resolve) => (done = resolve)));
      await removeIt();
      await step(to.settings());
      done();
      expect(await screen.findByText(/^Deleted caddy/)).toBeTruthy();
      expect(url()).toBe('/settings');
    });
  });

  it('deletes on the second click, and leaves nothing behind', async () => {
    await open();
    press('f');
    fireEvent.click(button('More'));
    fireEvent.click(item('Delete'));
    expect(mocked.deleteStash).not.toHaveBeenCalled();
    fireEvent.click(item(/again/));
    await waitFor(() => expect(url()).toBe('/'));
    expect(mocked.deleteStash).toHaveBeenCalledWith(ID);
    expect(loadRecentViews()).toEqual([]);
    expect(localStorage.getItem('clawstash_favorite_stashes')).not.toContain(ID);
  });

  it('has the backup only where one is set up', async () => {
    await open();
    fireEvent.click(button('More'));
    await waitFor(() => expect(mocked.getBackupStatus).toHaveBeenCalled());
    expect(screen.queryByText('GitHub backup')).toBeNull();
  });

  it('backs up one stash', async () => {
    mocked.getBackupStatus.mockResolvedValue({
      configured: true,
      states: [{ stash_id: ID, state: 'pending' }],
    } as never);
    mocked.triggerBackupSync.mockResolvedValue({ status: 'ok', message: 'Pushed' } as never);
    await open();
    fireEvent.click(button('More'));
    expect(await screen.findByText('waits')).toBeTruthy();
    fireEvent.click(item('Back up now'));
    await waitFor(() => expect(mocked.triggerBackupSync).toHaveBeenCalledWith({ stashId: ID }));
  });

  it('ends the error of its own backup only', async () => {
    mocked.getBackupStatus.mockResolvedValue({ configured: true, states: [] } as never);
    await open();
    const backUp = async (status: string, message: string) => {
      mocked.triggerBackupSync.mockResolvedValue({ status, message } as never);
      fireEvent.click(button('More'));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Back up now' }));
      expect(await screen.findByText(message)).toBeTruthy();
    };
    act(() => fail('Another one failed', 'backup/other'));
    await backUp('success', 'Pushed');
    expect(getNotices().error?.text).toBe('Another one failed');
    await backUp('error', 'Too large');
    await backUp('success', 'Pushed again');
    expect(getNotices().error).toBeNull();
  });
});

describe('the band', () => {
  it('shows what it hangs on first, ended ones last, and how many more there are', async () => {
    await open();
    await waitFor(() => expect(band()?.querySelectorAll('a')).toHaveLength(3));
    const ties = within(band()!).getAllByRole('link');
    expect(ties.map((it) => it.textContent)).toEqual([
      'proxynames this one',
      'keycloakboth on caddy',
      'nginxnamed here · ended',
    ]);
    expect(ties[1].classList).toContain('hot');
    fireEvent.click(button('9 more that belong together'));
    await waitFor(() => expect(url()).toBe(`/stash/${ID}?tab=belongs&file=caddy.md`));
    expect(band()).toBeNull();
  });

  it.each([
    ['nothing belongs to it', async () => ({ ...context, related: [], total: 0 })],
    ['the answer fails', () => Promise.reject(new Error('no'))],
  ])('takes no room when %s', async (_, answer) => {
    mocked.getRelated.mockImplementation(answer);
    await open();
    await waitFor(() => expect(band()).toBeNull());
  });

  it('keeps its room once it said that it is still being built', async () => {
    context = { ...context, ready: false, related: [], total: 0 };
    await open();
    await waitFor(() => expect(band()?.textContent).toContain('Still being built'));
    context.ready = true;
    refresh('stash/');
    await waitFor(() => expect(band()?.textContent).toContain('Nothing yet'));
  });
});

describe('a text from right to left', () => {
  /** Turned around itself only, not the row it stands in. */
  const own = (text: string) =>
    [...document.querySelectorAll('.sp :not(h1)')]
      .filter((it) =>
        [...it.childNodes].some((node) => node.nodeType === 3 && node.nodeValue?.includes(text)),
      )
      .map((it) => !!it.closest('[dir="auto"], bdi'));

  it('is set by itself in every place of the frame', async () => {
    stash.name = 'שרת — מפה';
    stash.state = 'פועל';
    stash.files[0]!.filename = 'קובץ.md';
    context.related = [tie('מפתח'), tie('בא', { by: 'agent', why: 'replaced by' })];
    context.belongs = null;
    await open();
    await waitFor(() => expect(band()?.querySelectorAll('a').length).toBeGreaterThan(1));
    fireEvent.click(button('More to copy'));
    await screen.findByRole('menuitem', { name: /^Copy file/ });
    for (const text of ['שרת', 'מפה', 'פועל', 'קובץ.md', 'מפתח', 'בא']) {
      expect(own(text).length, text).toBeGreaterThan(0);
      expect(own(text).every(Boolean), text).toBe(true);
    }
  });
});

describe('the page', () => {
  it('turns with keys and buttons and knows its place after a look at another tab', async () => {
    pageView.set('split');
    await open();
    await waitFor(() => expect(pager()).toBe('1 / 3'));
    press('ArrowRight');
    fireEvent.click(button('Next page'));
    expect(pager()).toBe('3 / 3');
    press('ArrowRight');
    expect(pager()).toBe('3 / 3');
    press('Home');
    expect(pager()).toBe('1 / 3');
    press('End');
    press('ArrowLeft');
    expect(pager()).toBe('2 / 3');
  });

  it('stays on its page when a click into the text focuses the window of the pages', async () => {
    pageView.set('split');
    await open();
    await waitFor(() => expect(pager()).toBe('1 / 3'));
    fireEvent.click(button('Next page'));
    expect(pager()).toBe('2 / 3');
    const view = document.querySelector<HTMLElement>('.sp-view')!;
    // Its own left edge lies on no page but the first.
    vi.spyOn(view, 'getClientRects').mockReturnValue([{ left: 0 }] as unknown as DOMRectList);
    fireEvent.focus(view);
    expect(pager()).toBe('2 / 3');
  });

  it('lists the sections of all files', async () => {
    await open();
    await waitFor(() => expect(document.querySelector('.sp-where')).toBeTruthy());
    fireEvent.click(document.querySelector('.sp-where')!);
    const names = screen.getAllByRole('menuitemradio').map((it) => it.getAttribute('title'));
    expect(names).toEqual(['caddy.md', 'Ports', 'Hosts', 'Caddyfile']);
  });

  it('marks the line of the address', async () => {
    await open(`/stash/${ID}?file=Caddyfile&line=2`);
    await waitFor(() => expect(document.querySelector('.in-focus')).toBeTruthy());
    expect(document.querySelector('.in-focus')!.textContent).toContain('respond ok');
    expect(front()).toBe('Caddyfile');
  });

  it('is one file that scrolls until the reader wants all on pages, and keeps the choice', async () => {
    await open();
    const view = () => document.querySelector<HTMLElement>('.sp-view')!;
    const choice = () => within(screen.getByRole('group', { name: 'View' }));
    const on = () => choice().getByRole('button', { pressed: true }).textContent;
    const names = choice().getAllByRole('button');
    expect(names.map((it) => it.textContent)).toEqual(['Auto', 'Single', 'Full', 'Split']);
    expect(on()).toBe('Auto');
    for (const [name, fit] of Object.entries({ Single: 'text', Full: 'whole', Auto: 'wide' })) {
      fireEvent.click(choice().getByRole('button', { name }));
      expect(view().dataset, name).toMatchObject({ mode: 'roll', fit });
      expect(mounted(), name).toEqual(['caddy.md']);
      expect(pager(), name).toBeUndefined();
    }
    expect(laidOut).not.toHaveBeenCalled();
    fireEvent.click(choice().getByRole('button', { name: 'Split' }));
    expect(pager()).toBe('1 / 3');
    expect(laidOut).toHaveBeenLastCalledWith(view());
    expect(view().dataset.fit).toBeUndefined();
    expect(mounted()).toEqual(['caddy.md', 'Caddyfile']);
    cleanup();
    await open();
    expect(on()).toBe('Split');
    expect(pager()).toBe('1 / 3');
    fireEvent.click(choice().getByRole('button', { name: 'Single' }));
    expect(pager()).toBeUndefined();
  });

  it('does not take over the choice of an older version', async () => {
    localStorage.setItem('clawstash-page-view', 'split');
    await open();
    expect(button('Auto').getAttribute('aria-pressed')).toBe('true');
    expect(pager()).toBeUndefined();
    fireEvent.click(button('Full'));
    expect(localStorage.getItem('clawstash_page_view')).toBe('full');
  });

  it('keeps the file in front over every change of the view', async () => {
    await open(`/stash/${ID}?file=Caddyfile`);
    for (const name of ['Single', 'Split', 'Full', 'Split', 'Auto']) {
      fireEvent.click(button(name));
      expect(front(), name).toBe('Caddyfile');
      expect(mounted(), name).toEqual(name === 'Split' ? ['caddy.md', 'Caddyfile'] : ['Caddyfile']);
    }
  });

  it('opens a section of another file, whose headings it keeps', async () => {
    await open(`/stash/${ID}?file=Caddyfile`);
    // Not read yet: only its name.
    expect(sections()).toEqual(['caddy.md', 'Caddyfile']);
    pick('caddy.md');
    await waitFor(() => expect(mounted()).toEqual(['caddy.md']));
    fireEvent.click(inList(/^Caddyfile/));
    await waitFor(() => expect(mounted()).toEqual(['Caddyfile']));
    expect(sections()).toEqual(['caddy.md', 'Ports', 'Hosts', 'Caddyfile']);
    pick('Hosts');
    await waitFor(() => expect(mounted()).toEqual(['caddy.md']));
    expect(front()).toBe('caddy.md');
  });

  it('forgets the headings of a file that has changed since', async () => {
    await open();
    fireEvent.click(inList(/^Caddyfile/));
    await waitFor(() => expect(mounted()).toEqual(['Caddyfile']));
    stash.files[0]!.content = '# Caddy\n\n## Elsewhere\n\nTwo.\n';
    stash.version = 8;
    refresh('stash/');
    await waitFor(() => expect(inList(/^caddy\.md/).textContent).not.toContain('64 B'));
    expect(sections()).toEqual(['caddy.md', 'Caddyfile']);
  });

  it('keeps the headings of a file in which only the text below them changed', async () => {
    await open();
    stash.files[0]!.content += '\nOne sentence more.\n';
    stash.version = 8;
    refresh('stash/');
    await screen.findByText('One sentence more.');
    fireEvent.click(inList(/^Caddyfile/));
    await waitFor(() => expect(mounted()).toEqual(['Caddyfile']));
    expect(sections()).toEqual(['caddy.md', 'Ports', 'Hosts', 'Caddyfile']);
  });

  it('turns no pages in a low window, says so, and does again in a higher one', async () => {
    pageView.set('split');
    const high = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
    await open();
    expect(mounted()).toEqual(['caddy.md']);
    expect(pager()).toBeUndefined();
    expect(screen.getByText('Window too low for Split')).toBeTruthy();
    high.mockReturnValue(476);
    resized('.sp-view');
    expect(pager()).toBe('1 / 3');
    expect(screen.queryByText(/for Split$/)).toBeNull();
  });

  it('turns no pages of a text that takes too long, says so, and tries again when chosen anew', async () => {
    await open();
    laidOut.mockReturnValueOnce({ mode: 'pages', pages: 3, turn: 1000, slow: true });
    fireEvent.click(button('Split'));
    expect(mounted()).toEqual(['caddy.md']);
    expect(pager()).toBeUndefined();
    expect(screen.getByText('Too long for Split')).toBeTruthy();
    resized('.sp-view');
    expect(laidOut).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Full'));
    expect(screen.queryByText(/for Split$/)).toBeNull();
    fireEvent.click(button('Split'));
    expect(pager()).toBe('1 / 3');
    expect(laidOut).toHaveBeenCalledTimes(2);
  });

  it('tries a text that took too long again once it has changed', async () => {
    await open();
    laidOut.mockReturnValueOnce({ mode: 'pages', pages: 3, turn: 1000, slow: true });
    fireEvent.click(button('Split'));
    expect(pager()).toBeUndefined();
    stash.files[0]!.content = '# Caddy\n\nShort.\n';
    stash.version = 8;
    refresh('stash/');
    await waitFor(() => expect(pager()).toBe('1 / 3'));
    expect(screen.queryByText(/for Split$/)).toBeNull();
  });

  it('shows another file when the one in front is gone', async () => {
    await open(`/stash/${ID}?file=Caddyfile`);
    stash.files.pop();
    stash.version = 8;
    refresh('stash/');
    await waitFor(() => expect(mounted()).toEqual(['caddy.md']));
    expect(front()).toBe('caddy.md');
    expect(document.querySelector('.sp-file .in')?.textContent).toContain('In front of all.');
  });

  it('scrolls on the phone whatever is chosen, and offers no choice there', async () => {
    window.innerWidth = 390;
    pageView.set('split');
    await open();
    const { dataset } = document.querySelector<HTMLElement>('.sp-view')!;
    expect(dataset).toMatchObject({ mode: 'roll', fit: 'wide' });
    expect(mounted()).toEqual(['caddy.md']);
    expect(screen.queryByText(/for Split$/)).toBeNull();
    // The menu says the name already, and "…" of the stash has the rest.
    expect(document.querySelector('.sp-file-head')).toBeNull();
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
  });

  it('has contents, pager and views in the row of the tabs, and no foot', async () => {
    pageView.set('split');
    await open();
    await waitFor(() => expect(pager()).toBe('1 / 3'));
    const names = row()
      .getAllByRole('button')
      .map((it) => it.getAttribute('aria-label') ?? it.textContent);
    expect(names.slice(1)).toEqual([
      ...['Previous page', 'Next page', 'Auto', 'Single', 'Full', 'Split', 'Full window'],
    ]);
    expect(document.querySelector('.sp-tabs .sp-where')).toBeTruthy();
    expect(document.querySelector('.sp-foot')).toBeNull();
  });

  it('has the contents as an icon where the row is tight, and the views as a menu', async () => {
    window.innerWidth = 760;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(736);
    await open();
    expect((await screen.findByRole('button', { name: 'Contents' })).textContent).toBe('');
    fireEvent.click(button('Auto'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Split/ }));
    expect(pager()).toBe('1 / 3');
    expect(button('Split').getAttribute('aria-haspopup')).toBe('menu');
  });

  it.each(['page', 'source', 'changes', 'versions', 'details', 'belongs'])(
    'has the full window last in the row on the tab %s, the views only on the first',
    async (tab) => {
      history.replaceState(null, '', `/stash/${ID}?tab=${tab}`);
      render(<App />);
      const full = await screen.findByRole('button', { name: 'Full window' });
      expect(row().getAllByRole('button').at(-1)).toBe(full);
      expect(!!screen.queryByRole('group', { name: 'View' })).toBe(tab === 'page');
    },
  );

  it('fills the window and comes back with Escape, without leaving the stash', async () => {
    await open();
    const full = button('Full window');
    const big = () => !!document.querySelector('.sp.big');
    full.focus();
    fireEvent.click(full);
    expect([big(), full.getAttribute('aria-pressed'), band()]).toEqual([true, 'true', null]);
    expect(document.activeElement).toBe(full);
    // The same button leads back.
    fireEvent.click(full);
    expect([big(), button('Full window')]).toEqual([false, full]);
    fireEvent.click(full);
    press('Escape');
    expect(big()).toBe(false);
    expect(url()).toBe(`/stash/${ID}`);
  });
});

describe('tabs, files and keys', () => {
  it('goes to a tab without an entry in the history, with the file in front', async () => {
    await open(`/stash/${ID}?file=Caddyfile`);
    const { length } = history;
    press('2');
    await waitFor(() => expect(url()).toBe(`/stash/${ID}?tab=source&file=Caddyfile`));
    press('4');
    await waitFor(() => expect(url()).toContain('tab=versions'));
    expect(screen.getByRole('link', { name: /^Versions/ }).getAttribute('aria-current')).toBe(
      'page',
    );
    press('1');
    await waitFor(() => expect(url()).not.toContain('tab='));
    expect(history.length).toBe(length);
  });

  it('opens a file and edits it at the place one reads', async () => {
    await open();
    fireEvent.click(within(list()!).getByRole('button', { name: /^Caddyfile/ }));
    await waitFor(() => expect(url()).toBe(`/stash/${ID}?file=Caddyfile`));
    expect(front()).toBe('Caddyfile');
    press('e');
    await waitFor(() => expect(url()).toBe(`/stash/${ID}/edit?file=Caddyfile`));
  });

  it('has what belongs together as a tab on the phone, and no band', async () => {
    window.innerWidth = 390;
    await open();
    expect(await screen.findByRole('link', { name: /^Belongs/ })).toBeTruthy();
    expect(band()).toBeNull();
    expect(pager()).toBeUndefined();
    const foot = within(document.querySelector<HTMLElement>('.sp-foot')!);
    expect(foot.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe(
      `/stash/${ID}/edit?file=caddy.md`,
    );
    expect(foot.getByRole('button', { name: 'Copy caddy.md' })).toBeTruthy();
    // One file at a time here as on Source: the same menu leads to the others.
    fireEvent.click(await screen.findByRole('button', { name: /^caddy\.md\s*1\/2/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Caddyfile/ }));
    await waitFor(() => expect(url()).toBe(`/stash/${ID}?file=Caddyfile`));
    expect(mounted()).toEqual(['Caddyfile']);
    press('2');
    fireEvent.click(await screen.findByRole('button', { name: /^Caddyfile\s*2\/2/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^caddy\.md/ }));
    await waitFor(() => expect(url()).toBe(`/stash/${ID}?tab=source&file=caddy.md`));
  });
});

describe('the list of files', () => {
  const chips = () => document.querySelector('.sp-files');

  it('has all files in their order with their size, and no second time above', async () => {
    await open();
    const items = within(list()!).getAllByRole('button');
    expect(items.map((it) => it.textContent)).toEqual(['caddy.md64 B', 'Caddyfile29 B']);
    expect(items.map((it) => it.title)).toEqual(['caddy.md', 'Caddyfile']);
    expect(front()).toBe('caddy.md');
    expect(chips()).toBeNull();
  });

  it.each([
    ['source', true],
    ['changes', true],
    ['versions', false],
    ['details', false],
    ['belongs', false],
  ])('on the tab %s: %s', async (tab, there) => {
    history.replaceState(null, '', `/stash/${ID}?tab=${tab}`);
    render(<App />);
    await screen.findByRole('navigation', { name: 'Stash' });
    expect(!!list()).toBe(there);
    expect(chips()).toBeNull();
  });

  it('gives way to the row of the tabs in a narrow window, and the page stays as it is', async () => {
    await open();
    const view = document.querySelector('.sp-view');
    window.innerWidth = 1000;
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(list()).toBeNull());
    expect(chips()).toBeTruthy();
    expect(front()).toBe('caddy.md');
    expect(document.querySelector('.sp-view')).toBe(view);
  });

  it('is not there for one file', async () => {
    stash.files.pop();
    await open();
    expect(list()).toBeNull();
    expect(chips()).toBeTruthy();
  });

  it('opens a file, and the open one at its start', async () => {
    await open();
    const view = document.querySelector<HTMLElement>('.sp-view')!;
    fireEvent.click(inList(/^Caddyfile/));
    await waitFor(() => expect(mounted()).toEqual(['Caddyfile']));
    expect(front()).toBe('Caddyfile');
    fireEvent.wheel(view);
    view.scrollTop = 300;
    // A picture that arrives does not pull the reader back to the start of the line.
    fireEvent.load(view.querySelector('.sp-file')!);
    expect(view.scrollTop).toBe(300);
    fireEvent.click(inList(/^Caddyfile/));
    expect(view.scrollTop).toBe(0);
    expect(mounted()).toEqual(['Caddyfile']);
  });
});

describe('the place in a file that scrolls', () => {
  /** How far down line 9 stands, the heading "Hosts". */
  let down = 0;
  const HOSTS = `/stash/${ID}?file=caddy.md&line=9`;
  /** What stays visible above a line one goes to. */
  const ABOVE = 48;
  const view = () => document.querySelector<HTMLElement>('.sp-view')!;
  const scrolled = async (under: string) => {
    Object.assign(document, { elementFromPoint: () => document.querySelector(under) });
    await act(async () => {
      fireEvent.scroll(view());
      await new Promise((done) => setTimeout(done, 200));
    });
  };
  const read = async (y: number, under: string) => {
    fireEvent.wheel(view());
    view().scrollTop = y;
    await scrolled(under);
  };
  beforeEach(() => {
    down = 500;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const top = this.dataset.line === '9' ? down - view().scrollTop : 0;
      return new DOMRect(0, top, 800, 20);
    });
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (
      this: HTMLElement,
    ) {
      return [this.getBoundingClientRect()] as unknown as DOMRectList;
    });
  });
  afterEach(() => void Reflect.deleteProperty(document, 'elementFromPoint'));

  it('holds while what stands above it grows, until the reader moves', async () => {
    await open(HOSTS);
    expect(view().scrollTop).toBe(500 - ABOVE);
    down = 3000;
    resized('.sp-strip');
    expect(view().scrollTop).toBe(3000 - ABOVE);
    await read(3200, '[data-line="9"]');
    down = 4000;
    resized('.sp-strip');
    expect(view().scrollTop).toBe(3200);
  });

  it('is the same line in a view of another width', async () => {
    await open();
    await read(470, '[data-line="9"]');
    down = 900;
    fireEvent.click(button('Single'));
    expect(view().scrollTop).toBe(900 - ABOVE);
  });

  it('is not the start of a file without lines after a new size or in another view', async () => {
    await open(`/stash/${ID}?file=Caddyfile`);
    await read(2000, '[data-file]');
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1374);
    resized('.sp-view');
    expect(view().scrollTop).toBe(2000);
    fireEvent.click(button('Full'));
    expect(view().scrollTop).toBe(2000);
  });

  it('is the line one went to, though a line near the end does not get to the top', async () => {
    await open(HOSTS);
    const place = placeOf(to.stash(ID, { file: 'caddy.md', line: 9 }));
    expect(place).toMatchObject({ file: 'caddy.md', line: 9 });
    // The browser tells of the jump itself; another line stands at the top.
    await scrolled('[data-line="5"]');
    down = 900;
    fireEvent.click(button('Single'));
    expect(view().scrollTop).toBe(900 - ABOVE);
    // From here on it is the reader who scrolls.
    await read(300, '[data-line="1"]');
    fireEvent.click(button('Full'));
    expect(view().scrollTop).not.toBe(900 - ABOVE);
  });

  it('is the line of a section in a file that was not mounted, before anything is painted', async () => {
    await open();
    fireEvent.click(inList(/^Caddyfile/));
    await waitFor(() => expect(mounted()).toEqual(['Caddyfile']));
    sections();
    pick('Hosts');
    expect(mounted()).toEqual(['caddy.md']);
    expect(view().scrollTop).toBe(500 - ABOVE);
  });

  it('is in the file that shows, though a new one before it moves the ids of the headings', async () => {
    window.innerWidth = 390;
    const text = '# Notes\n\n## Setup\n\nOne.\n\n## Usage\n\nTwo.\n';
    stash.files = [file('alpha.md', text), file('beta.md', `${text}\nMore.\n`)];
    await open(`/stash/${ID}?file=beta.md`);
    fireEvent.click(await screen.findByRole('button', { name: /^beta\.md\s*2\/2/ }));
    pick('alpha.md');
    await waitFor(() => expect(mounted()).toEqual(['alpha.md']));
    stash.files.unshift(file('aaa.md', text));
    stash.version = 8;
    refresh('stash/');
    await screen.findByRole('button', { name: /^alpha\.md\s*2\/3/ });
    expect(button('Copy alpha.md')).toBeTruthy();
  });

  it('is named in the row of the tabs too', async () => {
    await open();
    const where = () => document.querySelector('.sp-where')?.textContent;
    // Hosts stands further down than what counts as read.
    await waitFor(() => expect(where()).toBe('Ports'));
    fireEvent.click(inList(/^Caddyfile/));
    await waitFor(() => expect(where()).toBe('Caddyfile'));
  });
});

describe('the lower edge of a stash', () => {
  const has = (name: string) => document.querySelector('main')!.classList.contains(name);
  const there = () => 'band' in document.querySelector('main')!.dataset;

  it('is where the band lies over the text, in every view and on every tab that has it', async () => {
    await open();
    expect(has('sp-over')).toBe(true);
    fireEvent.click(button('Split'));
    expect(has('sp-over')).toBe(true);
    for (const [key, tab, over] of [
      ['2', 'source', true],
      ['3', 'changes', true],
      ['4', 'versions', true],
      ['5', 'details', false],
    ] as const) {
      press(key);
      await waitFor(() => expect(url()).toContain(`tab=${tab}`));
      expect([has('sp-over'), !!band()], tab).toEqual([over, over]);
    }
  });

  it('shows the band once, and not again for a file, a view or a tab', async () => {
    await open();
    await waitFor(() => expect(there()).toBe(true));
    // Away with it.
    press('5');
    await waitFor(() => expect(url()).toContain('tab=details'));
    const wait = () => act(async () => void (await new Promise((done) => setTimeout(done, 200))));
    press('1');
    await waitFor(() => expect(band()).toBeTruthy());
    await wait();
    expect(there()).toBe(false);
    fireEvent.click(inList(/^Caddyfile/));
    fireEvent.click(button('Full'));
    press('2');
    await waitFor(() => expect(url()).toContain('tab=source'));
    await wait();
    expect(there()).toBe(false);
  });

  it('leaves the bar of long lines in Source free', async () => {
    await open();
    press('2');
    fireEvent.click(await screen.findByRole('switch', { name: 'Wrap' }));
    expect(has('sp-barred')).toBe(true);
    fireEvent.click(screen.getByRole('switch', { name: 'Wrap' }));
    expect(has('sp-barred')).toBe(false);
  });

  it('never on the phone', async () => {
    window.innerWidth = 390;
    await open();
    expect(has('sp-over')).toBe(false);
  });
});

describe('loading and saving', () => {
  it('writes the full ID in place of a short one, and asks once', async () => {
    await open(`/stash/11111111?file=Caddyfile`);
    await waitFor(() => expect(url()).toBe(`/stash/${ID}?file=Caddyfile`));
    expect(mocked.getStash).toHaveBeenCalledTimes(1);
  });

  it('has an answer for a stash that is gone, and forgets it', async () => {
    recordRecentView({ id: ID, title: 'gone' });
    const alert = await openWith(new ApiHttpError('Stash not found', 404));
    expect(alert.textContent).toContain('There is no stash with this ID');
    expect(loadRecentViews()).toEqual([]);
  });

  it('says that a short ID fits several, and offers the search', async () => {
    const alert = await openWith(new ApiHttpError('ambiguous', 400), '1111');
    expect(alert.textContent).toContain('More than one stash has an ID that starts with 1111');
    expect(within(alert).getByRole('link', { name: 'Search for it' })).toBeTruthy();
  });

  it('tries again when the server was away', async () => {
    const alert = await openWith(new Error('Network error'));
    mocked.getStash.mockResolvedValue(stash);
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('navigation', { name: 'Stash' })).toBeTruthy();
  });

  it('shows what was saved at once, and hands on what went wrong', async () => {
    await open();
    await saveStash(ID, { state: 'Runs 2.2' });
    expect(await screen.findByText('Runs 2.2')).toBeTruthy();
    mocked.updateStash.mockRejectedValue(new Error('Too long'));
    await expect(saveStash(ID, { state: 'x' })).rejects.toThrow('Too long');
  });
});
