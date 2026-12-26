// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiHttpError } from '../../../api';
import App from '../../app/App';
import { dismiss, getNotices } from '../../app/toast';
import { forgetAll } from '../../app/useLoad';
import { fileOf, ID, stashOf } from './sample';

vi.mock('../../../api', async (original) => {
  const real = await original<typeof import('../../../api')>();
  return {
    ...real,
    api: Object.fromEntries(Object.keys(real.api).map((name) => [name, vi.fn()])),
  };
});
vi.mock('../../map/MapScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { MapScreen: () => <Screen title="Map">{null}</Screen> };
});
vi.mock('../../stash/StashScreen', async () => {
  const { Screen } = await import('../../app/Screen');
  return { StashScreen: () => <Screen title="Page">{null}</Screen> };
});

const mocked = vi.mocked(api);
class NoLayout {
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoLayout);
  for (const method of Object.values(mocked)) method.mockResolvedValue(undefined as never);
  mocked.adminCheckSession.mockResolvedValue({ authenticated: true, authRequired: false } as never);
  mocked.listStashes.mockResolvedValue({ stashes: [], total: 0 } as never);
  mocked.getTags.mockResolvedValue([]);
  mocked.getMetadataKeys.mockResolvedValue([]);
  mocked.listTokens.mockResolvedValue({ tokens: [] });
  mocked.getStash.mockImplementation(async () => stashOf());
});
afterEach(() => {
  cleanup();
  forgetAll();
  Object.values(getNotices()).forEach((it) => it && dismiss(it.id));
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function open(address = `/stash/${ID}/edit`) {
  history.replaceState(null, '', address);
  render(<App />);
  return screen.findByRole<HTMLTextAreaElement>('textbox', { name: /^Text of/ }, { timeout: 5000 });
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const put = (area: HTMLTextAreaElement, value: string) =>
  fireEvent.change(area, { target: { value } });

const saveKey = () => fireEvent.keyDown(document.activeElement!, { key: 's', ctrlKey: true });
const naming = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'File name' });
const sent = () => mocked.updateStash.mock.lastCall?.[1];
const selected = (field: HTMLInputElement) =>
  field.value.slice(field.selectionStart!, field.selectionEnd!);
/** From the menu of the file, or the one that adds one. */
async function name(menu: RegExp, item: string) {
  fireEvent.click(button(menu));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
  await waitFor(() => expect(document.activeElement).toBe(naming()));
  return naming();
}
const rename = () => name(/^More for/, 'Rename');

describe('a field that is still open', () => {
  beforeEach(() => mocked.updateStash.mockImplementation(async () => stashOf({ version: 8 })));

  it('goes into the save: a file name', async () => {
    await open();
    put((await rename()) as never, 'new.md');
    saveKey();
    await waitFor(() => expect(sent()).toBeTruthy());
    expect(sent()!.files!.map((it) => it.filename)).toEqual(['new.md', 'Caddyfile']);
  });

  it('goes into the save: a metadata key', async () => {
    await open();
    fireEvent.click(button('Details'));
    fireEvent.click(await screen.findByRole('button', { name: /^Add/ }));
    const field = screen.getByRole<HTMLInputElement>('combobox', { name: 'Add metadata key' });
    field.focus();
    put(field as never, 'purpose');
    saveKey();
    await waitFor(() => expect(sent()).toBeTruthy());
    expect(Object.keys(sent()!.metadata!)).toContain('purpose');
  });

  it('stops the save with a name that does not go, and says so there', async () => {
    await open();
    put((await rename()) as never, 'x/y.md');
    saveKey();
    await waitFor(() => expect(document.activeElement).toBe(naming()));
    expect(naming().getAttribute('aria-invalid')).toBe('true');
    const why = document.getElementById(naming().getAttribute('aria-describedby')!)!;
    expect(why.getAttribute('role')).toBe('alert');
    expect(why.textContent).toMatch(/a file name has no slash/);
    expect(sent()).toBeUndefined();
  });
});

describe('the name of a file', () => {
  it('goes as a whole for a new one, and the focus into its text', async () => {
    await open();
    const field = await name(/^Add a file/, 'New file');
    expect(selected(field)).toBe('notes-2.md');
    put(field as never, 'zz.md');
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Text of zz.md'),
    );
  });

  it('goes without its ending for an old one, and the focus back to the file', async () => {
    await open();
    for (const key of ['Enter', 'Escape']) {
      const field = await rename();
      expect(selected(field)).toBe(key === 'Enter' ? 'notes' : 'new');
      if (key === 'Enter') put(field as never, 'new.md');
      fireEvent.keyDown(field, { key });
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'File name' })).toBeNull());
      await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^new\.md/));
    }
  });
});

describe('EditScreen', () => {
  it('opens the file and the line of the address, once', async () => {
    mocked.getStash.mockResolvedValue(
      stashOf({ files: [fileOf('a.md', 'one'), fileOf('b.md', 'one\ntwo\nthree')] }),
    );
    const area = await open(`/stash/${ID}/edit?file=b.md&line=3`);
    expect(area.getAttribute('aria-label')).toBe('Text of b.md');
    await waitFor(() => expect(area.selectionStart).toBe(8));
    area.setSelectionRange(1, 1);
    fireEvent.select(area);
    for (const [from, to] of [
      ['b.md', 'a.md'],
      ['a.md', 'b.md'],
    ]) {
      fireEvent.click(button(from!));
      fireEvent.click(screen.getByRole('menuitemradio', { name: new RegExp(`^${to}`) }));
    }
    const again = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text of b.md' });
    expect(again.selectionStart).toBe(1);
  });

  it('takes the first file when the one of the address is gone', async () => {
    const area = await open(`/stash/${ID}/edit?file=gone.md&line=2`);
    expect(area.selectionStart).toBe(0);
  });

  it('counts what is typed and offers the version it will write', async () => {
    const area = await open();
    expect(button('Save').disabled).toBe(true);
    put(area, area.value.replace('two', 'TWO'));
    await screen.findByText('1 line changed');
    expect(button('Save v8').disabled).toBe(false);
    expect(document.querySelectorAll('.ed-line.new')).toHaveLength(1);
  });

  it('keeps text and undo across the tabs', async () => {
    const area = await open();
    const before = area.value;
    put(area, 'other');
    fireEvent.click(button('Details'));
    expect(screen.queryByRole('textbox', { name: /^Text of/ })).toBeNull();
    fireEvent.click(button(/^Edit/));
    const again = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: /^Text of/ });
    expect(again.value).toBe('other');
    fireEvent.keyDown(again, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(again.value).toBe(before));
  });

  it('lets the keyboard out with Esc', async () => {
    const area = await open();
    fireEvent.pointerDown(area);
    area.focus();
    expect(fireEvent.keyDown(area, { key: 'Escape' })).toBe(true);
    // Not prevented: the browser moves on to the next field.
    expect(fireEvent.keyDown(area, { key: 'Tab' })).toBe(true);
  });

  it('shows the text of a stash as text, never as HTML', async () => {
    mocked.getStash.mockImplementation(async () =>
      stashOf({ name: '<img src=x onerror=alert(1)>', state: '<b>bold</b>' }),
    );
    const area = await open();
    put(area, '<img src=x onerror=alert(1)>\n<script>alert(1)</script>');
    fireEvent.click(button(/^Changes/));
    await waitFor(() => expect(document.querySelector('.ed-change')).toBeTruthy());
    expect(document.querySelector('.ed img, .ed script')).toBeNull();
  });

  it('starts side by side switched off and remembers the switch', async () => {
    await open();
    const both = screen.getByRole('switch', { name: 'Side by side' });
    expect(both.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(both);
    expect(screen.getByRole('region', { name: 'Page' })).toBeTruthy();
    expect(localStorage.getItem('clawstash_side_by_side')).toBe('on');
    fireEvent.click(both);
  });

  it('says when there is no such stash', async () => {
    mocked.getStash.mockRejectedValue(new ApiHttpError('Not found', 404));
    history.replaceState(null, '', `/stash/${ID}/edit`);
    render(<App />);
    expect(await screen.findByText('There is no such stash')).toBeTruthy();
  });
});
