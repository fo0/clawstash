// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import type { StashContext, Tie } from '../../../knowledge-types';
import type { AccessLogEntry, Stash } from '../../../types';
import App from '../../app/App';
import { dismiss, getNotices } from '../../app/toast';
import { forgetAll } from '../../app/useLoad';
import { dropPlace } from '../place';

vi.mock('../../../api', async (original) => {
  const real = await original<typeof import('../../../api')>();
  return {
    ...real,
    api: Object.fromEntries(Object.keys(real.api).map((name) => [name, vi.fn()])),
  };
});
const download = vi.hoisted(() => vi.fn());
vi.mock('../../../utils/download', () => ({ downloadTextFile: download }));

const ID = '11111111-1111-4111-8111-111111111111';
const mocked = vi.mocked(api);
let stash: Stash;
let context: StashContext;
let log: AccessLogEntry[];

const file = (filename: string, content: string, encoding: 'utf8' | 'base64' = 'utf8') => ({
  id: filename,
  stash_id: ID,
  filename,
  content,
  language: '',
  sort_order: 0,
  attachment: false,
  encoding,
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
  state: `${id} runs`,
  updated: '2026-12-01T00:00:00.000Z',
  changed: false,
  ...more,
});
const calls = (count: number, more: Partial<AccessLogEntry>) =>
  Array.from({ length: count }, (_, i) => ({
    id: `${more.source}${i}`,
    stash_id: ID,
    source: 'mcp' as const,
    action: 'read',
    timestamp: new Date(Date.now() - i * 1000).toISOString(),
    ...more,
  }));

/** What stands in the row of the tabs. */
const inRow = () => within(screen.getByRole('navigation', { name: 'Stash' }));
const url = () => location.pathname + location.search;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const part = (name: string) => within(screen.getByRole('region', { name }));
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const sent = () => mocked.updateStash.mock.calls.map(([, input]) => input);
/** Copies run one after the other, so each is waited for. */
const copiedBy = async (name: string) => {
  const write = vi.mocked(navigator.clipboard.writeText).mockClear();
  fireEvent.click(button(name));
  await waitFor(() => expect(write).toHaveBeenCalled());
  return write.mock.lastCall![0];
};

async function open(tab: string, more = '') {
  history.replaceState(null, '', `/stash/${ID}?tab=${tab}${more}`);
  render(<App />);
  await screen.findByRole('navigation', { name: 'Stash' });
  await waitFor(() => expect(document.querySelector('.sp-page')).toBeTruthy());
}
async function edit() {
  await open('details');
  fireEvent.click(button('Edit details'));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  forgetAll();
  dropPlace(ID);
  stash = {
    id: ID,
    name: 'caddy',
    description: 'In **front** of all',
    tags: ['proxy', 'web'],
    metadata: { host: 'example.com', ports: [80, 443] },
    version: 7,
    archived: false,
    backup_enabled: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-02T00:00:00.000Z',
    state: 'Runs 2.1',
    links: [{ to: 'hub', as: 'part_of', name: 'The hub' }],
    files: [file('caddy.yml', 'one: 1\ntwo: 2\nthree: 3\n'), file('blob.bin', 'AAEC', 'base64')],
  };
  context = {
    ready: true,
    related: [
      tie('keycloak', { changed: true }),
      tie('nginx', { ended: true }),
      tie('hub', { by: 'agent', why: 'part of' }),
    ],
    total: 3,
    belongs: null,
    changed: null,
  };
  log = [...calls(130, { client: 'nightly' }), ...calls(2, { source: 'ui' })];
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
  mocked.findStashes.mockResolvedValue({ stashes: [{ id: ID, reads: 94 }], total: 1 } as never);
  mocked.getTags.mockResolvedValue([]);
  mocked.getMetadataKeys.mockResolvedValue([]);
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.getBackupSettings.mockResolvedValue({ unhealthy: false } as never);
  mocked.getBuildVersion.mockResolvedValue({ update_available: false, latest: null } as never);
  mocked.getStash.mockImplementation(async () => structuredClone(stash));
  mocked.getRelated.mockImplementation(async () => structuredClone(context));
  mocked.getAccessLog.mockImplementation(async () => log);
  mocked.getBackupStatus.mockResolvedValue({ configured: false, states: [] } as never);
  mocked.updateStash.mockImplementation(async (_, input) => {
    const content = input.name !== undefined || input.description !== undefined;
    stash = { ...stash, ...input, version: stash.version + (content ? 1 : 0) } as Stash;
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

describe('Source', () => {
  it('puts the clicked line into the address, without a step in the history', async () => {
    await open('source');
    const steps = history.length;
    const second = () => document.querySelector('[data-line="2"]')!;
    fireEvent.click(second().querySelector('.in-t')!);
    expect(url()).not.toContain('line=');
    fireEvent.click(second().querySelector('.in-n')!);
    expect(url()).toBe(`/stash/${ID}?tab=source&file=caddy.yml&line=2`);
    expect(history.length).toBe(steps);
    await waitFor(() => expect(second().className).toContain('in-focus'));
  });

  it('switches wrap and line numbers, and remembers it', async () => {
    await open('source');
    const numbers = () => screen.getByRole('switch', { name: 'Line numbers' });
    expect(numbers().getAttribute('aria-checked')).toBe('true');
    expect(
      inRow()
        .getAllByRole('switch')
        .map((it) => it.textContent),
    ).toEqual(['Wrap', 'Line numbers']);
    fireEvent.click(numbers());
    expect(numbers().getAttribute('aria-checked')).toBe('false');
    expect(document.querySelector('.in-n')).toBeNull();
    cleanup();
    await open('source');
    expect(numbers().getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('switch', { name: 'Wrap' }).getAttribute('aria-checked')).toBe('true');
  });

  it('offers a binary file as attachment, without switches', async () => {
    await open('source', '&file=blob.bin');
    expect(part('blob.bin').getByText('blob.bin')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(document.querySelector('.sp-tools')?.textContent).toBe('');
  });
});

describe('Details, to read', () => {
  it('says all about the stash', async () => {
    log = [...log, ...calls(1, { action: 'state' })];
    await open('details');
    await screen.findByText('94 times');
    expect(part('How it stands').getByText('Runs 2.1')).toBeTruthy();
    expect(part('How it stands').getByText('Set by an agent')).toBeTruthy();
    expect(part('Description').getByText('front').tagName).toBe('STRONG');
    const tag = part('Tags').getByRole('link', { name: 'proxy' });
    expect(tag.getAttribute('href')).toBe('/?view=table&tag=proxy');
    const hub = part('Belongs together').getByRole('link', { name: /hub/ });
    expect([hub.getAttribute('href'), hub.textContent]).toEqual(['/stash/hub', 'hubPart of']);
    expect(await copiedBy('Copy ports')).toBe('[80,443]');
    expect(JSON.parse(await copiedBy('JSON'))).toEqual(stash.metadata);
    expect(await copiedBy('Copy cURL of caddy.yml')).toContain(
      `/api/stashes/${ID}/files/caddy.yml/raw`,
    );
  });

  it('says when the state is only the first sentence of the page', async () => {
    delete stash.state;
    mocked.findStashes.mockResolvedValue({ stashes: [{ id: ID, state: 'Caddy.' }] } as never);
    await open('details');
    expect(await screen.findByText('First sentence of the page')).toBeTruthy();
    expect(part('How it stands').getByText('Caddy.')).toBeTruthy();
  });

  it('shows the backup with its commit', async () => {
    mocked.getBackupStatus.mockResolvedValue({
      configured: true,
      repoFullName: 'example/backup',
      states: [{ stash_id: ID, state: 'error', error: 'No access', last_commit_sha: 'abcdef1234' }],
    } as never);
    await open('details');
    const row = (await screen.findByText('Backup')).parentElement!;
    expect(row.textContent).toMatch(/Failed.*abcdef1.*No access/);
  });
});

describe('Access', () => {
  it('filters by source, shows more on demand and exports what is shown', async () => {
    await open('details');
    await screen.findByRole('slider', { name: /^Calls per day/ });
    expect(mocked.getAccessLog).toHaveBeenCalledWith(ID, 1000);
    const access = part('Access');
    const rows = () => access.getAllByRole('row').length - 1;
    expect(rows()).toBe(12);
    fireEvent.click(access.getByRole('button', { name: 'Show 100 more' }));
    expect(rows()).toBe(112);
    fireEvent.click(access.getByRole('button', { name: 'Web 2' }));
    expect(rows()).toBe(2);
    fireEvent.click(access.getByRole('button', { name: 'Export CSV' }));
    const [name, text] = download.mock.lastCall!;
    expect(name).toContain(ID);
    expect(text.trim().split('\r\n')).toHaveLength(3);
  });

  it('gives the bars to the arrow keys', async () => {
    await open('details');
    const bars = await screen.findByRole('slider', { name: /^Calls per day/ });
    fireEvent.keyDown(bars, { key: 'Home' });
    expect(bars.getAttribute('aria-valuenow')).toBe('0');
    expect(bars.getAttribute('aria-valuetext')).toMatch(/0 reads, 0 writes$/);
  });
});

describe('Details, to change', () => {
  it('sends only what changed, and says which version it makes', async () => {
    await edit();
    expect(button('Save')).toBeTruthy();
    type('How it stands', 'Runs 2.2');
    expect(button('Save').title).toContain('no new version');
    type('Description', 'New');
    fireEvent.click(button('Save v8'));
    await waitFor(() => expect(button('Edit details')).toBe(document.activeElement));
    expect(inRow().getByRole('button', { name: 'Edit details' })).toBeTruthy();
    expect(sent()).toEqual([{ description: 'New', state: 'Runs 2.2' }]);
    expect(screen.getByText('Saved v8')).toBeTruthy();
  });

  it('leaves the field with Esc, then the form, and gives it back', async () => {
    await edit();
    type('Description', 'Typed');
    field('Description').focus();
    fireEvent.keyDown(field('Description'), { key: 'Escape' });
    expect(field('Description').value).toBe('Typed');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Description' })).toBeNull();
    fireEvent.click(button('Undo'));
    expect(field('Description').value).toBe('Typed');
  });

  it('keeps the input when the server says no', async () => {
    mocked.updateStash.mockRejectedValueOnce(new Error('Disk is full'));
    await edit();
    type('Description', 'Typed');
    fireEvent.click(button('Save v8'));
    await screen.findByText('Disk is full');
    expect(field('Description').value).toBe('Typed');
    await waitFor(() => expect(button('Save v8').hasAttribute('disabled')).toBe(false));
  });

  it('stops once when the same field was changed elsewhere, and takes over the rest', async () => {
    await edit();
    type('Description', 'Mine');
    const updated_at = '2026-12-03T00:00:00.000Z';
    stash = { ...stash, version: 8, description: 'Theirs', tags: ['new'], updated_at };
    fireEvent.click(button('Save v8'));
    expect((await screen.findByText(/^Changed meanwhile/)).textContent).toContain('Description');
    expect(sent()).toEqual([]);
    expect(field('Description').value).toBe('Mine');
    fireEvent.click(await screen.findByRole('button', { name: 'Save v9' }));
    await waitFor(() => expect(sent()).toEqual([{ description: 'Mine' }]));
    expect(stash.tags).toEqual(['new']);
  });

  it('keeps a form that was left', async () => {
    await edit();
    type('Description', 'Typed');
    const tabs = within(screen.getByRole('navigation', { name: 'Stash' }));
    fireEvent.click(tabs.getByRole('link', { name: 'Source' }));
    await waitFor(() => expect(url()).toContain('tab=source'));
    fireEvent.click(tabs.getByRole('link', { name: 'Details' }));
    await waitFor(() => expect(field('Description').value).toBe('Typed'));
  });
});

it('sets a text from right to left by itself, whatever stands around it', async () => {
  const own = (text: string) =>
    [...document.querySelectorAll('.sp-page *')]
      .filter((it) =>
        [...it.childNodes].some((node) => node.nodeType === 3 && node.nodeValue?.includes(text)),
      )
      .map((it) => !!it.closest('[dir="auto"], bdi'));
  const check = (...texts: string[]) => {
    for (const text of texts) {
      expect(own(text).length, text).toBeGreaterThan(0);
      expect(own(text).every(Boolean), text).toBe(true);
    }
  };
  stash.state = 'פועל';
  stash.tags = ['תגית'];
  stash.metadata = { מפתח: 'ערך' };
  stash.files[0]!.filename = 'קובץ.yml';
  context.related = [tie('שרת', { state: 'רץ' })];
  await open('details');
  await waitFor(() => check('פועל', 'תגית', 'מפתח', 'ערך', 'קובץ.yml', 'שרת'));
  cleanup();
  await open('belongs');
  await waitFor(() => check('שרת', 'רץ'));
});

describe('Belongs', () => {
  it('lists all with reason, state and mark', async () => {
    await open('belongs');
    const list = within(await screen.findByRole('list', { name: 'Belongs together' }));
    const rows = list.getAllByRole('link');
    expect(rows.map((it) => it.getAttribute('href')).sort()).toEqual(
      ['/stash/hub', '/stash/keycloak', '/stash/nginx'].sort(),
    );
    const of = (name: string) => rows.find((it) => it.textContent?.startsWith(name))!;
    expect(of('keycloak').textContent).toMatch(/both on caddykeycloak runschanged/);
    expect(of('nginx').textContent).toMatch(/ended$/);
  });

  it('says when it could not be loaded, and tries again', async () => {
    mocked.getRelated.mockRejectedValueOnce(new Error('No answer'));
    await open('belongs');
    await screen.findByText('No answer');
    fireEvent.click(button('Try again'));
    expect(await screen.findByRole('list', { name: 'Belongs together' })).toBeTruthy();
  });
});
