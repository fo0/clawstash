// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiHttpError, setAuthToken } from '../../../api';
import type { Stash } from '../../../types';
import { loadDraft, saveDraft, type EditorDraft } from '../../../utils/editor-draft';
import { dismiss, getNotices } from '../../app/toast';
import { forgetAll } from '../../app/useLoad';
import { useSession } from '../../app/useSession';
import { newSlot } from '../draft';
import { useEditor, type EditorOptions } from '../useEditor';
import { fileOf, ID, stashOf } from './sample';

vi.mock('../../../api', async (original) => {
  const real = await original<typeof import('../../../api')>();
  return {
    ...real,
    setAuthToken: vi.fn(),
    api: Object.fromEntries(Object.keys(real.api).map((name) => [name, vi.fn()])),
  };
});

const mocked = vi.mocked(api);
/** What the server holds. */
let stored: Stash;

beforeEach(() => {
  history.replaceState(null, '', `/stash/${ID}/edit`);
  stored = stashOf();
  mocked.getStash.mockImplementation(async () => stored);
  mocked.updateStash.mockImplementation(async (_id, input) => {
    const { files, links: _links, ...rest } = input;
    const next = files ? files.map((it) => fileOf(it.filename, it.content)) : stored.files;
    const version = Object.keys(rest).some((key) => key !== 'state') || files ? 1 : 0;
    stored = { ...stored, ...rest, files: next, version: stored.version + version } as Stash;
    return stored;
  });
  mocked.createStash.mockImplementation(async (input) =>
    stashOf({
      ...(input as object),
      id: 'new-id',
      version: 1,
      files: input.files.map((it) => fileOf(it.filename, it.content)),
    }),
  );
});
afterEach(() => {
  cleanup();
  forgetAll();
  Object.values(getNotices()).forEach((it) => it && dismiss(it.id));
  localStorage.clear();
  vi.resetAllMocks();
});

const open = (options: EditorOptions = { stash: stored }) =>
  renderHook((props: EditorOptions) => useEditor(props), { initialProps: options });
type Opened = ReturnType<typeof open>;
const now = (it: Opened) => it.result.current;
const said = () => getNotices().notice?.text;

function type(it: Opened, content: string, file = 0) {
  const row = now(it).form.files[file]!;
  const caret = { start: content.length, end: content.length };
  act(() => now(it).write(row.id, { text: content, ...caret }, { start: 0, end: 0 }));
}
const save = (it: Opened) => act(() => now(it).save());
const change = (from: string, to: string) => stashOf().files[0]!.content.replace(from, to);

describe('saving', () => {
  it('sends only what changed and opens the page at the same place', async () => {
    const it = open({ stash: stored, place: () => ({ file: 'notes.md', line: 4 }) });
    expect(now(it).ready).toBe(false);
    type(it, change('two', 'TWO'));
    expect(now(it)).toMatchObject({ dirty: true, version: 8, ready: true });
    await save(it);
    const [id, input] = mocked.updateStash.mock.lastCall!;
    expect(id).toBe(ID);
    expect(Object.keys(input)).toEqual(['files']);
    expect(said()).toBe('Saved v8');
    expect(location.pathname + location.search).toBe(`/stash/${ID}?file=notes.md&line=4`);
    expect(now(it).dirty).toBe(false);
  });

  it('promises no version for the state alone', async () => {
    const it = open();
    act(() => now(it).set({ state: 'Stands still.' }));
    expect(now(it)).toMatchObject({ version: 0, ready: true });
    await save(it);
    expect(mocked.updateStash.mock.lastCall![1]).toEqual({ state: 'Stands still.' });
    expect(said()).toBe('Saved');
  });

  it('passes on what others may still say as a hint', async () => {
    const check = [{ id: 'x', name: 'Keycloak', says: '2.9.1' }];
    mocked.updateStash.mockResolvedValue({ ...stashOf({ version: 8 }), check } as never);
    const it = open();
    type(it, 'Now 2.10');
    await save(it);
    expect(said()).toBe('Saved v8. Keycloak may still say 2.9.1');
  });

  it('refuses two files of one name, says so until it is mended', async () => {
    const it = open();
    const [first, second] = now(it).form.files;
    act(() => now(it).rename(second!.id, 'notes.md'));
    let wrong: number | undefined;
    await act(async () => void (wrong = await now(it).save()));
    expect(wrong).toBe(first!.id);
    expect(now(it).problem).toBe('Two files are named "notes.md"');
    expect(mocked.updateStash).not.toHaveBeenCalled();
    act(() => now(it).rename(second!.id, 'Caddyfile2'));
    expect(now(it).problem).toBe('');
  });

  it('takes tags along that were typed but not confirmed', async () => {
    const it = open({ stash: stored, pendingTags: () => ['tls'] });
    act(() => now(it).set({ name: 'Proxy' }));
    await save(it);
    expect(mocked.updateStash.mock.lastCall![1]).toEqual({ name: 'Proxy', tags: ['proxy', 'tls'] });
  });

  it('keeps what is typed while the answer is under way', async () => {
    const it = open();
    let answer = () => {};
    mocked.updateStash.mockImplementation(async () => {
      await new Promise<void>((done) => (answer = done));
      return stashOf({ version: 8, files: [fileOf('notes.md', 'first'), stored.files[1]!] });
    });
    type(it, 'first');
    let done: Promise<unknown>;
    act(() => void (done = now(it).save()));
    await waitFor(() => expect(mocked.updateStash).toHaveBeenCalled());
    type(it, 'first and second');
    await act(async () => {
      answer();
      await done;
    });
    expect(now(it)).toMatchObject({ dirty: true, version: 9 });
    expect(now(it).form.files[0]!.content).toBe('first and second');
    expect(location.pathname).toBe(`/stash/${ID}/edit`);
  });
});

describe('somebody else saved meanwhile', () => {
  const theirs = () =>
    stashOf({ version: 8, files: [fileOf('notes.md', change('five', 'FIVE')), stored.files[1]!] });

  it('stops before saving over it, and puts mine on top', async () => {
    const it = open();
    type(it, change('one', 'ONE'));
    stored = theirs();
    await save(it);
    expect(mocked.updateStash).not.toHaveBeenCalled();
    expect(now(it).theirs?.version).toBe(8);
    expect(now(it).ready).toBe(false);
    act(() => now(it).keepMine());
    expect(now(it)).toMatchObject({ theirs: null, version: 9, notes: [] });
    await save(it);
    const files = mocked.updateStash.mock.lastCall![1].files!;
    expect(files[0]!.content).toBe(change('one', 'ONE').replace('five', 'FIVE'));
  });

  it('says where both changed the same lines', async () => {
    const it = open();
    type(it, change('five', 'mine'));
    stored = theirs();
    await save(it);
    act(() => now(it).keepMine());
    expect(now(it).form.files[0]!.content).toBe(change('five', 'mine'));
    expect(now(it).notes).toEqual(['Changed on both sides, yours is kept: notes.md']);
  });

  it('gives mine back after taking theirs', async () => {
    const it = open();
    type(it, change('one', 'ONE'));
    stored = theirs();
    await save(it);
    act(() => now(it).takeTheirs());
    expect(now(it).form.files[0]!.content).toBe(change('five', 'FIVE'));
    expect(now(it).dirty).toBe(false);
    act(() => getNotices().notice!.undo!());
    expect(now(it).form.files[0]!.content).toBe(change('one', 'ONE'));
    expect(now(it).theirs?.version).toBe(8);
  });

  it('follows quietly while nothing is typed', () => {
    const it = open();
    it.rerender({ stash: theirs() });
    expect(now(it).base?.version).toBe(8);
    expect(now(it)).toMatchObject({ theirs: null, dirty: false });
  });

  it('goes on as a new stash when it was deleted', async () => {
    const it = open();
    type(it, 'kept');
    mocked.getStash.mockRejectedValue(new ApiHttpError('Not found', 404));
    await save(it);
    expect(now(it).gone).toBe(true);
    act(() => now(it).asNew());
    await save(it);
    expect(mocked.createStash.mock.lastCall![0].files[0]!.content).toBe('kept');
  });
});

/** As an install before #860 kept it: the state is a row of the metadata. */
const old = {
  savedAt: Date.now() - 60_000,
  baseVersion: 7,
  name: 'Caddy',
  description: 'The way in',
  tags: ['proxy'],
  metadata: [
    { key: 'owner', value: 'ops' },
    { key: 'port', value: '443' },
    { key: 'state', value: 'Written before.' },
  ],
  files: [{ filename: 'notes.md', content: 'draft', language: 'markdown' }],
};

describe('drafts', () => {
  it('offers one from before #860 and never puts it over the text by itself', async () => {
    saveDraft(ID, old);
    const it = open();
    expect(now(it).form.files[0]!.content).toContain('# Caddy');
    expect(now(it).offer?.draft.name).toBe('Caddy');
    await act(() => now(it).restore(now(it).offer!));
    expect(now(it).form).toMatchObject({ state: 'Written before.', tags: ['proxy'] });
    expect(now(it).form.files.map((it) => it.content)).toEqual(['draft']);
    expect(now(it).fields).toEqual(['state', 'files']);
    expect(now(it).draftAt).toBe(old.savedAt);
  });

  it('compares an older one with the version it was written on', async () => {
    saveDraft(ID, old);
    stored = stashOf({ version: 8, description: 'Changed since' });
    const { state: _state, ...before } = stashOf();
    mocked.getVersion.mockResolvedValue({ ...before, metadata: before.metadata } as never);
    const it = open({ stash: stored });
    await act(() => now(it).restore(now(it).offer!));
    expect(mocked.getVersion).toHaveBeenCalledWith(ID, 7);
    expect(now(it).fields).not.toContain('description');
    expect(now(it).theirs?.version).toBe(8);
    act(() => now(it).keepMine());
    expect(now(it).form.description).toBe('Changed since');
    expect(now(it).form.files[0]!.content).toBe('draft');
  });

  it('writes the state as metadata, and drops it when nothing is left to save', async () => {
    vi.useFakeTimers();
    try {
      const it = open();
      type(it, 'typed');
      act(() => now(it).set({ state: 'So.' }));
      act(() => vi.advanceTimersByTime(1500));
      const draft = loadDraft(ID)!;
      expect(draft).toMatchObject({ baseVersion: 7, name: 'Caddy' });
      expect(draft.files[0]).toMatchObject({ filename: 'notes.md', content: 'typed' });
      expect(draft.metadata).toContainEqual(
        expect.objectContaining({ key: 'state', value: 'So.' }),
      );
      act(() => now(it).set({ state: 'Runs.' }));
      act(() => void now(it).step(now(it).form.files[0]!.id, 'undo'));
      act(() => vi.advanceTimersByTime(1500));
      expect(loadDraft(ID)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes on where one left a moment ago', async () => {
    const it = open();
    type(it, 'left');
    it.unmount();
    expect(said()).toBe('Draft kept');
    const again = open();
    await waitFor(() => expect(now(again).form.files[0]!.content).toBe('left'));
    expect(now(again).offer).toBeNull();
  });

  it('is gone after Cancel and after Discard', () => {
    const it = open();
    type(it, 'typed');
    act(() => now(it).cancel());
    it.unmount();
    expect(said()).toBeUndefined();
    expect(loadDraft(ID)).toBeNull();
    saveDraft(ID, old);
    const again = open();
    act(() => now(again).discard(now(again).offer!));
    expect(now(again).offer).toBeNull();
    expect(loadDraft(ID)).toBeNull();
  });
});

describe('a file with other line ends', () => {
  it('keeps them where nothing was written, over undo and saving', async () => {
    const raw = 'one\r\ntwo\nthree\r\nfour\r\n';
    stored = stashOf({ files: [fileOf('a.txt', raw)] });
    const it = open();
    type(it, 'one\ntwo\nthreeX\nnew\nfour\n');
    expect(now(it).form.files[0]!.content).toBe('one\r\ntwo\nthreeX\r\nnew\r\nfour\r\n');
    act(() => void now(it).step(now(it).form.files[0]!.id, 'undo'));
    expect(now(it).form.files[0]!.content).toBe(raw);
    expect(now(it).dirty).toBe(false);
    type(it, 'one\ntwo\nthree\nfour\nfive');
    await save(it);
    expect(mocked.updateStash.mock.lastCall![1].files![0]!.content).toBe(raw + 'five');
  });
});

describe('a session that ends while one writes', () => {
  const refuse = (status: number) => new ApiHttpError('Insufficient permissions', status);
  const session = { authenticated: true, authRequired: true } as never;
  const KEY = 'clawstash_admin_token';
  const signedIn = async () => {
    localStorage.setItem(KEY, 'old');
    mocked.adminCheckSession.mockResolvedValue(session);
    const it = renderHook(() => useSession());
    await waitFor(() => expect(it.result.current.session).toBeTruthy());
    return it;
  };

  it.each([401, 403])(
    'asks for the sign-in after a %i, and the text is still there',
    async (status) => {
      const who = await signedIn();
      const it = open();
      type(it, 'mine');
      mocked.getStash.mockRejectedValue(refuse(status));
      mocked.adminCheckSession.mockResolvedValue({
        authenticated: false,
        authRequired: true,
      } as never);
      await save(it);
      expect(who.result.current.session?.authenticated).toBe(false);
      expect(getNotices().error).toBeNull();
      // The login takes the place of the editor.
      it.unmount();
      expect(now(open()).form.files[0]!.content).toBe('mine');
    },
  );

  it('takes the token of another tab that signed in again', async () => {
    await signedIn();
    const it = open();
    type(it, 'mine');
    localStorage.setItem(KEY, 'new');
    mocked.getStash.mockRejectedValueOnce(refuse(403));
    await save(it);
    expect(setAuthToken).toHaveBeenLastCalledWith('new');
    expect(mocked.updateStash).toHaveBeenCalledTimes(1);
    expect(said()).toBe('Saved v8');
  });

  it('shows the error when the session is not the reason', async () => {
    await signedIn();
    const it = open();
    type(it, 'mine');
    mocked.updateStash.mockRejectedValue(refuse(403));
    await save(it);
    expect(getNotices().error?.text).toMatch(/Insufficient permissions/);
    expect(mocked.updateStash).toHaveBeenCalledTimes(1);
  });
});

describe('drafts of others', () => {
  const second = () => new Promise((done) => setTimeout(done, 1100));
  const wait = () => act(second);
  const texts = () =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith('clawstash_editor_draft:'))
      .map((key) => (JSON.parse(localStorage.getItem(key)!) as EditorDraft).files[0]!.content)
      .sort();
  /** As after a crash or a reload: nothing is known but what the browser stores. */
  const crash = (it: Opened) => {
    it.unmount();
    forgetAll();
  };

  it('stay on offer whatever is typed, over a reload and a save, until the reader decides', async () => {
    const first = open();
    type(first, 'first');
    crash(first);
    const it = open();
    expect(now(it).offer?.draft.files[0]!.content).toBe('first');
    type(it, 'second');
    await wait();
    expect(texts()).toEqual(['first', 'second']);
    crash(it);

    const again = open();
    expect(now(again).offer?.draft.files[0]!.content).toBe('second');
    await act(() => now(again).restore(now(again).offer!));
    expect(now(again).form.files[0]!.content).toBe('second');
    expect(now(again).offer?.draft.files[0]!.content).toBe('first');
    await save(again);
    expect(texts()).toEqual(['first']);
    again.unmount();

    const last = open();
    expect(now(last).offer?.draft.files[0]!.content).toBe('first');
    act(() => now(last).discard(now(last).offer!));
    expect(now(last).offer).toBeNull();
    expect(texts()).toEqual([]);
  });

  it('come back when Restore is taken back', async () => {
    const first = open();
    type(first, 'first');
    crash(first);
    const it = open();
    type(it, 'second');
    await act(() => now(it).restore(now(it).offer!));
    expect(now(it).offer).toBeNull();
    act(() => getNotices().notice!.undo!());
    expect(now(it).form.files[0]!.content).toBe('second');
    expect(now(it).offer?.draft.files[0]!.content).toBe('first');
    await wait();
    expect(texts()).toEqual(['first', 'second']);
  });

  it('are not touched by a copy of another stash, and are offered to every new one', async () => {
    const it = open({ fresh: true });
    type(it, 'important');
    crash(it);
    const copy = open({ template: stored, slot: newSlot(ID), fresh: true });
    expect(now(copy).form.files[0]!.content).toContain('# Caddy');
    expect(now(copy).offer?.draft.files[0]!.content).toBe('important');
    type(copy, 'copied');
    await wait();
    await save(copy);
    copy.unmount();
    expect(texts()).toEqual(['important']);
    expect(now(open({ fresh: true })).offer?.draft.files[0]!.content).toBe('important');
  });

  it('stay when another tab with the same stash has nothing to save any more', async () => {
    const [a, b] = [open(), open()];
    type(a, 'text of a');
    await wait();
    type(b, 'b');
    await wait();
    expect(texts()).toEqual(['b', 'text of a']);
    act(() => void now(b).step(now(b).form.files[0]!.id, 'undo'));
    expect(texts()).toEqual(['text of a']);
    act(() => now(b).cancel());
    b.unmount();
    expect(texts()).toEqual(['text of a']);
  });

  it('are bounded: the oldest goes, not the one on offer', async () => {
    const at = (n: number) => ({
      ...old,
      savedAt: Date.now() - n * 1000,
      files: [{ filename: 'notes.md', content: `draft ${n}`, language: '' }],
    });
    [5, 4, 3, 2, 1].forEach((n, i) => saveDraft(i ? `${ID}#${i + 1}` : ID, at(n)));
    const it = open();
    expect(now(it).offer?.draft.files[0]!.content).toBe('draft 1');
    type(it, 'typed');
    await wait();
    expect(texts()).toEqual(['draft 1', 'draft 2', 'draft 3', 'draft 4', 'typed']);
  });
});

describe('a new stash', () => {
  it('is named after its first heading, its file after the name', async () => {
    const it = open({ fresh: true });
    expect(now(it).ready).toBe(false);
    type(it, '# Printer\n\nOn the left.');
    expect(now(it)).toMatchObject({ name: 'Printer', ready: true });
    act(() => now(it).setName('Office printer'));
    expect(now(it).form.files[0]!.filename).toBe('office-printer.md');
    await save(it);
    expect(mocked.createStash.mock.lastCall![0]).toMatchObject({ name: 'Office printer' });
    expect(said()).toBe('Created');
  });

  it('copies another one with all its files', async () => {
    const it = open({ template: stored });
    expect(now(it)).toMatchObject({ base: null, ready: true, name: 'Caddy' });
    await save(it);
    const input = mocked.createStash.mock.lastCall![0];
    expect(input).toMatchObject({ tags: ['proxy'], metadata: { owner: 'ops', port: 443 } });
    expect(input.files.map((it) => it.filename)).toEqual(['notes.md', 'Caddyfile']);
  });
});

describe('files', () => {
  it('has a place to write in a stash without any', async () => {
    stored = stashOf({ files: [] });
    const it = open();
    expect(now(it).dirty).toBe(false);
    type(it, 'text');
    await save(it);
    expect(now(it).problem).toBe('The file needs a name');
  });

  it('takes one from the disk, moves it, deletes it and brings it back', async () => {
    const it = open();
    await act(() => now(it).importFiles([new File(['hello'], 'hello.txt')]));
    expect(now(it).form.files.map((row) => row.filename)).toEqual([
      'notes.md',
      'Caddyfile',
      'hello.txt',
    ]);
    const row = now(it).form.files[2]!;
    expect(now(it).front).toBe(row.id);
    act(() => now(it).move(row.id, -1));
    act(() => now(it).remove(row.id));
    expect(now(it).form.files).toHaveLength(2);
    act(() => getNotices().notice!.undo!());
    expect(now(it).form.files.map((it) => it.filename)).toEqual([
      'notes.md',
      'hello.txt',
      'Caddyfile',
    ]);
  });

  it('forgets the steps of a text that was replaced', async () => {
    const it = open();
    type(it, 'typed');
    const row = now(it).form.files[0]!;
    await act(() => now(it).replaceFile(row.id, new File(['other bytes'], 'x.txt')));
    expect(now(it).form.files[0]!.content).toBe('other bytes');
    act(() => expect(now(it).step(row.id, 'undo')).toBeNull());
  });
});
