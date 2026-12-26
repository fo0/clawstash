// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import type { Stash, StashVersion } from '../../../types';
import { forgetAll } from '../../app/useLoad';
import { ChangesTab } from '../ChangesTab';
import { showAs } from '../useChangePages';

vi.mock('../../../api', async (original) => {
  const real = await original<typeof import('../../../api')>();
  return {
    ...real,
    api: Object.fromEntries(Object.keys(real.api).map((name) => [name, vi.fn()])),
  };
});
vi.mock('../../app/store', async (original) => ({
  ...(await original<typeof import('../../app/store')>()),
  useApp: () => ({ width: 'wide' }),
}));
const mocked = vi.mocked(api);
const ID = '22222222-2222-4222-8222-222222222222';

let files: Record<string, [old: string, now: string]>;
const versionOf = (side: 0 | 1) =>
  ({
    id: ID,
    stash_id: ID,
    name: 'n',
    description: '',
    tags: [],
    metadata: {},
    version: side + 1,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-02T00:00:00.000Z',
    files: Object.entries(files).map(([filename, texts], sort_order) => ({
      filename,
      content: texts[side],
      language: '',
      sort_order,
    })),
  }) as unknown as Stash & StashVersion;

const scrolled: (string | undefined)[] = [];
beforeEach(() => {
  localStorage.clear();
  showAs.set('page');
  forgetAll();
  scrolled.length = 0;
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(476);
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this.dataset.file);
  };
  files = {
    'a.md': ['# Head\n\nRuns 2.1 here.\n\nLast one.', '# Head\n\nRuns 2.2 here.\n\nLast two.'],
    'b.yml': ['port: 1', 'port: 2'],
  };
  mocked.getRelated.mockResolvedValue({
    ready: true,
    related: [],
    total: 0,
    belongs: null,
    changed: null,
  });
  mocked.getSeen.mockResolvedValue({ until: null, since: null } as never);
  mocked.getVersion.mockImplementation(async () => versionOf(0));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const tab = (file: string, wish = 0) => (
  <ChangesTab
    stash={versionOf(1)}
    context={null}
    route={{ screen: 'stash', id: ID, tab: 'changes', file } as never}
    wish={wish}
  />
);
const seg = (name: string) => screen.findByRole('button', { name });
const all = (selector: string) =>
  [...document.querySelectorAll(selector)].map((it) => it.textContent);

it('shows Markdown in the page and other files as lines, until the reader wants lines', async () => {
  render(tab('a.md'));
  await waitFor(() => expect(all('.sv-page ins')).toEqual(['2.2', 'two']));
  expect(all('.sv-page del')).toEqual(['2.1', 'one']);
  expect(all('.t-add .t-tx')).toEqual(['port: 2']);
  expect(screen.getByText('3 changes')).toBeTruthy();

  fireEvent.click(await seg('Lines'));
  await waitFor(() => expect(all('.sv-page')).toEqual([]));
  expect(all('.t-add .t-tx')).toEqual(['Runs 2.2 here.', 'Last two.', 'port: 2']);
  expect(localStorage.getItem('clawstash_changes_as')).toBe('lines');

  fireEvent.click(await seg('In the page'));
  await waitFor(() => expect(all('.sv-page')).toHaveLength(1));
});

it('steps through the changes of the page', async () => {
  render(tab('a.md'));
  const next = await screen.findByRole('button', { name: /next change/i });
  fireEvent.click(next);
  expect(document.querySelector('[data-at]')?.textContent).toBe('Runs 2.12.2 here.');
  fireEvent.click(next);
  expect(document.querySelector('[data-at]')?.textContent).toBe('Last onetwo.');
  expect(screen.getByRole('status').textContent).toBe('2 / 3');
});

it('has no switch without a Markdown file', async () => {
  files = { 'b.yml': ['port: 1', 'port: 2'] };
  render(tab('b.yml'));
  await waitFor(() => expect(all('.t-add .t-tx')).toEqual(['port: 2']));
  expect(screen.queryByRole('button', { name: 'Lines' })).toBeNull();
});

it('shows lines where the page cannot show the change', async () => {
  files = { 'a.md': ['a **b**', 'a __b__'] };
  render(tab('a.md'));
  await waitFor(() => expect(all('.t-add .t-tx')).toEqual(['a __b__']));
  expect(await seg('In the page')).toBeTruthy();
});

it('shows the lines of a text nobody can lay out, and the other files as ever', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const deep = '>'.repeat(20_000);
  files = { 'a.md': [`${deep} one`, `${deep} two`], 'c.md': ['It is 1.', 'It is 2.'] };
  render(tab('a.md'));
  await waitFor(() => expect(all('.sv-page ins')).toEqual(['2']));
  expect(all('.t-add .t-tx')).toHaveLength(1);
});

it('works on a long file between the frames', async () => {
  const text = 'Some words of a long page.\n\n'.repeat(1500);
  files = { 'a.md': [`${text}Runs 2.1`, `${text}Runs 2.2`] };
  render(tab('a.md'));
  await screen.findByRole('region', { name: 'Changes', busy: true });
  await waitFor(() => expect(all('.sv-page ins')).toEqual(['2.2']), { timeout: 20_000 });
}, 30_000);

it('lets a name from right to left turn nothing but itself', async () => {
  files = { 'שלום.md': ['a 1', 'a 2'] };
  render(tab('שלום.md'));
  await waitFor(() => expect(all('.sv-page')).toHaveLength(1));
  expect(document.querySelector('.sv-file-head > b')?.getAttribute('dir')).toBe('auto');
});

it('scrolls to the file once more when its name is clicked again', async () => {
  const { rerender } = render(tab('a.md'));
  await waitFor(() => expect(all('.sv-page')).toHaveLength(1));
  expect(scrolled).toEqual([]);
  rerender(tab('b.yml', 1));
  rerender(tab('b.yml', 2));
  expect(scrolled).toEqual(['b.yml', 'b.yml']);
});
