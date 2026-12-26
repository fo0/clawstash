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
import { dropPlace } from '../place';
import { getHere } from '../../app/nav';
import { back, go, to } from '../../app/useRoute';
import { saveStash } from '../useStash';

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
vi.mock('../layout', async (original) => {
  const real = await original<typeof import('../layout')>();
  const book: Book = { mode: 'pages', pages: 3, across: 2, pitch: 500, turn: 1000, slow: false };
  return { ...real, layOut: () => book };
});

const ID = '11111111-1111-4111-8111-111111111111';
const mocked = vi.mocked(api);
let stash: Stash;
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
const chip = () => document.querySelector('.sp-chip[aria-current]')?.textContent;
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
      observe() {}
      disconnect() {}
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
    expect(chip()).toBe('Caddyfile');
  });

  it('fills the window and comes back with Escape, without leaving the stash', async () => {
    await open();
    fireEvent.click(button('Full window'));
    expect(document.querySelector('.sp.big')).toBeTruthy();
    press('Escape');
    expect(document.querySelector('.sp.big')).toBeNull();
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
    fireEvent.click(button('Caddyfile'));
    await waitFor(() => expect(url()).toBe(`/stash/${ID}?file=Caddyfile`));
    expect(chip()).toBe('Caddyfile');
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
    expect(foot.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe(`/stash/${ID}/edit`);
    expect(foot.getByRole('button', { name: 'Copy caddy.md' })).toBeTruthy();
    press('2');
    fireEvent.click(await screen.findByRole('button', { name: /^caddy\.md\s*1\/2/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Caddyfile/ }));
    await waitFor(() => expect(url()).toBe(`/stash/${ID}?tab=source&file=Caddyfile`));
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
