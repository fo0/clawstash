import { describe, expect, it } from 'vitest';
import { diffFiles, wordsFor } from '../diffs';
import {
  createInput,
  fieldsChanged,
  formOf,
  freeName,
  makesVersion,
  problemOf,
  rowOf,
  updateInput,
  type Form,
} from '../form';
import { newHistory, record, redo, undo } from '../history';
import { isNewer, mergeText, rebase } from '../merge';
import { fileNameFor, firstSentence, headingsOf, pastedName, proposedName } from '../names';
import { typed } from '../typing';
import { fileOf, stashOf } from './sample';

const at = (n: number) => ({ start: n, end: n });
const write = (form: Form, i: number, part: object): Form => ({
  ...form,
  files: form.files.map((row, k) => (k === i ? { ...row, ...part } : row)),
});

describe('what is sent', () => {
  const start = formOf(stashOf());
  it('is only what changed', () => {
    expect(updateInput(start, start)).toEqual({});
    expect(updateInput({ ...start, name: 'New' }, start)).toEqual({ name: 'New' });
    expect(updateInput({ ...start, tags: [] }, start)).toEqual({ tags: [] });
    expect(updateInput({ ...start, state: ' Stands. ' }, start)).toEqual({ state: 'Stands.' });
    const files = updateInput(write(start, 1, { content: 'x' }), start);
    expect(Object.keys(files)).toEqual(['files']);
    expect(files.files).toHaveLength(2);
  });
  it('keeps the state when the metadata is replaced', () => {
    const metadata = start.metadata.filter((it) => it.key !== 'port');
    expect(updateInput({ ...start, metadata }, start)).toEqual({
      metadata: { owner: 'ops' },
      state: 'Runs.',
    });
  });
  it('makes a version unless it is a note beside the text', () => {
    expect(makesVersion(['state', 'links'])).toBe(false);
    expect(makesVersion(['state', 'tags'])).toBe(true);
  });
  it('keeps the language of a binary file nobody touched', () => {
    const image = fileOf('a.png', 'iVBORw0K', {
      language: 'png',
      attachment: true,
      encoding: 'base64',
    });
    const before = formOf(stashOf({ files: [...stashOf().files, image] }));
    const { files } = updateInput(write(before, 0, { content: 'x' }), before);
    expect(files?.[2]).toMatchObject({ language: 'png', attachment: true, encoding: 'base64' });
  });
  it('leaves out a row without name and text', () => {
    const files = [...start.files, rowOf({ filename: '', content: '' })];
    expect(fieldsChanged({ ...start, files }, start)).toEqual([]);
    expect(createInput({ ...start, files }, 'Copy').files).toHaveLength(2);
  });
  it('counts another order as a change', () => {
    expect(fieldsChanged({ ...start, files: [...start.files].reverse() }, start)).toEqual([
      'files',
    ]);
  });
});

describe('what stands in the way', () => {
  const start = formOf(stashOf());
  it('is a name that is there twice, is missing or has a path', () => {
    const twice = write(start, 1, { filename: ' notes.md ' });
    expect(problemOf(twice)?.text).toBe('Two files are named "notes.md"');
    expect(problemOf(write(start, 1, { filename: '' }))?.row).toBe(start.files[1]!.id);
    expect(problemOf(write(start, 1, { filename: '../x' }))).toBeTruthy();
    expect(problemOf(start)).toBeNull();
  });
  it('finds a free name', () => {
    expect(freeName(start.files)).toBe('notes-2.md');
  });
});

describe('both sides changed', () => {
  it.each([
    ['two places', 'a b c d', 'A b c d', 'a b c D e', 'A b c D e', false],
    ['the same line', 'a b c', 'a mine c', 'a theirs c', 'a mine c', true],
    ['lines side by side', 'a b c', 'mine b c', 'a theirs c', 'mine theirs c', false],
    ['a clash and a change elsewhere', 'a b c d e', 'A b c d e', 'X b c d E', 'A b c d E', true],
    ['both the same', 'a b c', 'a X c', 'a X c', 'a X c', false],
    ['a line in at one spot', 'a b', 'a mine b', 'a theirs b', 'a mine b', true],
    ['mine deleted, theirs changed', 'a b c d', 'a c d', 'a B c D', 'a c D', true],
  ])('puts texts together: %s', (_what, was, mine, theirs, text, clash) => {
    const lines = (it: string) => it.replaceAll(' ', '\n');
    expect(mergeText(lines(was), lines(mine), lines(theirs))).toEqual({ text: lines(text), clash });
  });
  it('keeps the line ends of both', () => {
    expect(mergeText('a\r\nb\r\nc\n', 'A\r\nb\r\nc\n', 'a\r\nb\r\nC\n').text).toBe('A\r\nb\r\nC\n');
  });
  const base = stashOf();
  const start = formOf(base);
  it('takes mine where I changed something, theirs elsewhere', () => {
    const [notes, caddyfile] = base.files as [never, never];
    const theirs = stashOf({
      version: 8,
      description: 'Theirs',
      tags: ['proxy', 'agent'],
      metadata: { owner: 'ops', port: 8443 },
      files: [
        { ...(notes as object), content: '# Caddy\n\none\ntwo\nthree\nfour\nFIVE\n' } as never,
        caddyfile,
        fileOf('new.md', 'theirs'),
      ],
    });
    const mine = write({ ...start, name: 'Mine', tags: ['mine'] }, 0, {
      content: '# Caddy\n\nONE\ntwo\nthree\nfour\nfive\n',
    });
    const { form, both } = rebase(mine, start, theirs);
    expect(both).toEqual([]);
    expect(form.name).toBe('Mine');
    expect(form.description).toBe('Theirs');
    expect([...form.tags].sort()).toEqual(['agent', 'mine']);
    expect(form.metadata.find((it) => it.key === 'port')?.value).toBe('8443');
    expect(form.files.map((it) => it.filename)).toEqual(['notes.md', 'Caddyfile', 'new.md']);
    expect(form.files[0]!.content).toBe('# Caddy\n\nONE\ntwo\nthree\nfour\nFIVE\n');
    // Saved on top of theirs it sends nothing they wrote as mine.
    expect(fieldsChanged(form, formOf(theirs, mine.files))).toEqual(['name', 'tags', 'files']);
  });
  it('keeps mine in the same place and says so', () => {
    const theirs = stashOf({ version: 8, files: [fileOf('notes.md', 'theirs')] });
    const { form, both } = rebase(write(start, 0, { content: 'mine' }), start, theirs);
    expect(form.files.map((it) => it.content)).toEqual(['mine']);
    expect(both).toEqual(['notes.md']);
  });
  it('knows another version and other notes as newer', () => {
    expect(isNewer(stashOf({ version: 8 }), base)).toBe(true);
    expect(isNewer(stashOf({ state: 'Stands.' }), base)).toBe(true);
    expect(isNewer(stashOf({ version: 6 }), base)).toBe(false);
    expect(isNewer(stashOf(), base)).toBe(false);
  });
});

describe('undo', () => {
  it('takes letters as words, a paste alone, and gives them back', () => {
    const history = newHistory();
    let text = '';
    const put = (more: string, time: number) => {
      record(history, text, text + more, at(text.length), at(text.length + more.length), time);
      text += more;
    };
    [...'ab cd'].forEach((letter, i) => put(letter, i * 100));
    put('pasted text', 600);
    const back = [undo(history, text)!];
    while (back.at(-1)!.text) back.push(undo(history, back.at(-1)!.text)!);
    expect(back.map((it) => it.text)).toEqual(['ab cd', 'ab ', '']);
    expect(undo(history, '')).toBeNull();
    expect(redo(history, '')).toMatchObject({ text: 'ab ', start: 3 });
  });
  it('puts a replaced word back in one step', () => {
    const history = newHistory();
    record(history, '64 MB', '1 MB', { start: 0, end: 2 }, at(1), 0);
    record(history, '1 MB', '10 MB', at(1), at(2), 50);
    record(history, '10 MB', '100 MB', at(2), at(3), 90);
    expect(undo(history, '100 MB')).toEqual({ text: '64 MB', start: 0, end: 2 });
  });
});

describe('typing', () => {
  const key = (name: string, text: string, more: object = {}) =>
    typed({ key: name, shiftKey: false, ...more }, text, text.length, text.length, true)?.text;
  it('goes on with a list and ends it on an empty item', () => {
    expect(key('Enter', '- one')).toBe('- one\n- ');
    expect(key('Enter', '9. one')).toBe('9. one\n10. ');
    expect(key('Enter', '- [x] one')).toBe('- [x] one\n- [ ] ');
    expect(key('Enter', '- one\n- ')).toBe('- one\n');
    expect(key('Enter', 'one')).toBeUndefined();
  });
  it('indents, an empty item as a whole, and takes it back', () => {
    expect(key('Tab', 'a')).toBe('a  ');
    expect(key('Tab', '- one\n- ')).toBe('- one\n  - ');
    expect(key('Tab', '  - ', { shiftKey: true })).toBe('- ');
    expect(typed({ key: 'Tab', shiftKey: false }, 'a\nb', 0, 3)?.text).toBe('  a\n  b');
  });
  it('puts a bracket around what is chosen', () => {
    expect(typed({ key: '(', shiftKey: false }, 'abc', 1, 2)).toEqual({
      text: 'a(b)c',
      start: 2,
      end: 3,
    });
  });
});

describe('names', () => {
  const row = (content: string, filename = 'a.md') => rowOf({ filename, content });
  it('come from the content', () => {
    expect(proposedName([row('text\n\n## The **printer**\n')])).toBe('The printer');
    expect(proposedName([row('It stands on the left. More.')])).toBe('It stands on the left');
    expect(proposedName([row('a,b', 'data.csv')])).toBe('data');
    expect(proposedName([row('')])).toBe('');
  });
  it('leave out headings within code', () => {
    const text = '# A\n```\n# no\n```\n## B';
    expect(headingsOf(text).map((it) => [it.text, it.level, it.line])).toEqual([
      ['A', 1, 1],
      ['B', 2, 5],
    ]);
  });
  it('propose the first sentence for the state', () => {
    expect(firstSentence([row('# A\n\n- list\n\nVersion 2.9 runs. Then.')])).toBe(
      'Version 2.9 runs.',
    );
  });
  it('follow what is typed or pasted', () => {
    expect(fileNameFor('Office Printer!', 'notes.md')).toBe('office-printer.md');
    expect(pastedName('{"a": 1}')).toBe('notes.json');
    expect(pastedName('# Title\n\n- one\n- two\n')).toBe('notes.md');
  });
});

describe('words for the bar', () => {
  const start = formOf(stashOf());
  const words = (form: Form) => wordsFor(form, start, diffFiles(form, start));
  it('say what changed', () => {
    expect(words(start)).toEqual([]);
    expect(words(write(start, 1, { content: 'example.com {\n  x\n}\n' }))).toEqual([
      '1 line changed',
    ]);
    expect(words({ ...start, state: 'x' })).toEqual(['How it stands']);
    expect(words({ ...start, files: start.files.slice(0, 1) })).toEqual(['Caddyfile deleted']);
  });
  it('do not count the end of a new file as a line', () => {
    const form = { ...start, files: [...start.files, row2()] };
    expect(diffFiles(form, start).at(-1)?.count).toEqual({ plus: 2, less: 0 });
  });
  const row2 = () => rowOf({ filename: 'x.txt', content: 'a\nb\n' });
});
