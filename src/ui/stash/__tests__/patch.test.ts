import { applyPatch } from 'diff';
import { describe, expect, it } from 'vitest';
import type { StashVersion } from '../../../types';
import { changeOf, hasPatch, NOTHING, pairsOf, patchOf } from '../comparison';

// `git apply` took over 5,000 random patches of these kinds. What it refused
// before stands here, checked with the reader of `diff` and by the letter.

type Files = Record<string, string>;
const version = (files: Files): StashVersion => ({
  ...NOTHING,
  files: Object.entries(files).map(([filename, content]) => ({
    filename,
    content,
    language: '',
    sort_order: 0,
  })),
});
const changes = (old: Files, now: Files) =>
  pairsOf(version(old), version(now)).flatMap((pair) => changeOf(pair) ?? []);
const patch = (old: Files, now: Files) => changes(old, now).filter(hasPatch).map(patchOf).join('');
/** Without the two lines that name the files. */
const hunks = (old: string, now: string) => patch({ a: old }, { a: now }).split('\n').slice(3, -1);
const END = '\\ No newline at end of file';

describe('a line without a break at the end', () => {
  it.each([
    ['gets one', 'a\nb', 'a\nb\n', ['@@ -1,2 +1,2 @@', ' a', '-b', END, '+b']],
    ['loses it', 'a\nb\n', 'a\nb', ['@@ -1,2 +1,2 @@', ' a', '-b', '+b', END]],
    ['is no longer the last', 'a', 'a\nb', ['@@ -1,1 +1,2 @@', '-a', END, '+a', '+b', END]],
    ['becomes the last', 'a\nb\n', 'a', ['@@ -1,2 +1,1 @@', '-a', '-b', '+a', END]],
    ['stays', 'x\nb', 'y\nb', ['@@ -1,2 +1,2 @@', '-x', '+y', ' b', END]],
  ])('%s', (_, old, now, want) => {
    expect(hunks(old, now)).toEqual(want);
  });
});

describe('a text that is one break', () => {
  it.each([
    ['came out of nothing', '', '\n', ['@@ -0,0 +1,1 @@', '+']],
    ['became nothing', '\n', '', ['@@ -1,1 +0,0 @@', '-']],
    ['got a line', '\n', '\na\n', ['@@ -1,1 +1,2 @@', ' ', '+a']],
    ['lost its line', 'a\n\n', '\n', ['@@ -1,2 +1,1 @@', '-a', ' ']],
  ])('%s', (_, old, now, want) => {
    expect(hunks(old, now)).toEqual(want);
  });
});

describe('every text out of every other', () => {
  const texts = ['', '\n', '\n\n', 'a', 'a\n', 'a\nb', 'a\nb\n', 'a\r\nb\r\n', 'a\r\nb', '\na\n'];
  const far = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
  texts.push(far, `${far}\n`, `${far}\nend`, `start\n${far}`);

  it('comes out of the patch byte by byte', () => {
    for (const old of texts) {
      for (const now of texts) {
        if (old === now) continue;
        const [change] = changes({ a: old }, { a: now });
        const why = JSON.stringify([old, now]);
        expect(hasPatch(change!), why).toBe(true);
        const got = applyPatch(old, patchOf(change!), { autoConvertLineEndings: false });
        expect(got, why).toBe(now);
      }
    }
  });
});

describe('files that came, went or have another name', () => {
  it('has a patch for an empty one', () => {
    expect(patch({}, { a: '' })).toBe('diff --git a/a b/a\nnew file mode 100644\n');
    expect(patch({ a: '' }, {})).toBe('diff --git a/a b/a\ndeleted file mode 100644\n');
  });

  it('leaves a name with blanks and umlauts as it is, and quotes what git would cut', () => {
    const headOf = (name: string) => patch({}, { [name]: 'x\n' }).split('\n');
    expect(headOf('für alle.md')).toContain('+++ b/für alle.md');
    expect(headOf('a "b".md')[0]).toBe('diff --git "a/a \\"b\\".md" "b/a \\"b\\".md"');
    expect(headOf('a\tb')).toContain('+++ "b/a\\tb"');
    expect(headOf('a\\b')).toContain('+++ "b/a\\\\b"');
  });

  it('moves a file and changes its end in one patch', () => {
    const old = 'one\ntwo\nthree\nfour';
    expect(patch({ a: old }, { b: `${old}\n` }).split('\n')).toEqual([
      'diff --git a/a b/b',
      'rename from a',
      'rename to b',
      '--- a/a',
      '+++ b/b',
      '@@ -1,4 +1,4 @@',
      ' one',
      ' two',
      ' three',
      '-four',
      END,
      '+four',
      '',
    ]);
  });
});
