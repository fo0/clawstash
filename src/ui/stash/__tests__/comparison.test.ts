import { applyPatch } from 'diff';
import { describe, expect, it } from 'vitest';
import type { StashVersion, StashVersionFile } from '../../../types';
import {
  changeOf,
  fieldsOf,
  NOTHING,
  pairsOf,
  patchOf,
  startOf,
  type FileChange,
} from '../comparison';

const file = (filename: string, content: string, more: Partial<StashVersionFile> = {}) => ({
  filename,
  content,
  language: '',
  sort_order: 0,
  ...more,
});
const version = (files: StashVersionFile[], more: Partial<StashVersion> = {}): StashVersion => ({
  ...NOTHING,
  files,
  ...more,
});
const changes = (old: StashVersionFile[], now: StashVersionFile[]) =>
  pairsOf(version(old), version(now))
    .map(changeOf)
    .filter((it): it is FileChange => !!it);
const only = (old: string, now: string) => changes([file('a.md', old)], [file('a.md', now)])[0]!;

const LINES = Array.from({ length: 40 }, (_, i) => `line ${i}`);

describe('files of two versions', () => {
  it('names new and deleted files and leaves out what is the same', () => {
    const list = changes(
      [file('same.md', 'x\n'), file('old.md', 'one\ntwo\n')],
      [file('same.md', 'x\n'), file('new.md', 'other\n')],
    );
    expect(list.map(({ name, kind, facts, count }) => [name, kind, facts, count])).toEqual([
      ['new.md', 'new', ['new'], { plus: 1, less: 0 }],
      ['old.md', 'gone', ['deleted'], { plus: 0, less: 2 }],
    ]);
  });

  it('knows a renamed file by its text, also when a little of it changed', () => {
    const text = LINES.join('\n');
    const [same] = changes([file('a.md', text)], [file('b.md', text)]);
    expect(same).toMatchObject({ name: 'b.md', kind: 'changed', facts: ['was a.md'], blocks: [] });
    const [near] = changes(
      [file('c.md', 'nothing alike'), file('a.md', text)],
      [file('b.md', text.replace('line 7', 'seven'))],
    );
    expect(near).toMatchObject({ was: 'a.md', count: { plus: 1, less: 1 } });
  });

  it('does not take empty files for renamed ones', () => {
    expect(changes([file('a', '')], [file('b', '')]).map((it) => it.kind)).toEqual(['new', 'gone']);
  });

  it('tells the size of a binary file, not its lines', () => {
    const at = { encoding: 'base64' as const };
    const [change] = changes(
      [file('p.png', btoa('1234'), at)],
      [file('p.png', btoa('123456'), at)],
    );
    expect(change!.binary).toBe('Binary file changed (old 4 B → new 6 B)');
    expect(change!.blocks).toEqual([]);
    expect(patchOf(change!)).toBe(
      'diff --git a/p.png b/p.png\nBinary files a/p.png and b/p.png differ\n',
    );
  });

  it('says so when only line breaks, language or the attachment mark changed', () => {
    expect(only('a\nb\n', 'a\r\nb\r\n')).toMatchObject({
      facts: ['only other line breaks'],
      blocks: [],
    });
    expect(only('a\nb', 'a\nb\n').facts).toEqual(['only the last line break']);
    const [change] = changes(
      [file('a', 'x')],
      [file('a', 'x', { language: 'yaml', attachment: true })],
    );
    expect(change!.facts).toEqual(['language yaml', 'now an attachment']);
  });
});

describe('fields of two versions', () => {
  it('shows of tags and metadata what came and went, and the state by its name', () => {
    const old = version([], {
      name: 'caddy',
      tags: ['a', 'b'],
      metadata: { port: 80, state: 'up' },
    });
    const now = version([], {
      name: 'caddy',
      description: 'proxy',
      tags: ['b', 'c'],
      metadata: { port: 443, state: 'down', keep: { days: 3 } },
    });
    expect(fieldsOf(old, now)).toEqual([
      { label: 'Description', old: '', now: 'proxy' },
      { label: 'How it stands', old: 'up', now: 'down' },
      { label: 'Tags', old: 'a', now: 'c' },
      { label: 'Metadata', old: 'port: 80', now: 'port: 443\nkeep: {"days":3}' },
    ]);
  });

  it('shows another order of the same files', () => {
    const [a, b] = [file('a', '1'), file('b', '2')];
    expect(fieldsOf(version([a, b]), version([b, a]))).toEqual([
      { label: 'Order', old: 'a, b', now: 'b, a' },
    ]);
    expect(fieldsOf(version([a, b]), version([b]))).toEqual([]);
  });
});

describe('the copied diff', () => {
  const text = `${LINES.join('\n')}\n`;
  const cases: [string, string, string][] = [
    ['one line', text, text.replace('line 20', 'twenty')],
    ['first and last', text, text.replace('line 0\n', '').replace('line 39', 'end')],
    ['close and far', text, text.replace('line 3\n', 'x\ny\n').replace('line 9', 'z')],
    ['only added', text, `new\n${text}more\n`],
    ['from nothing', '', 'a\nb\n'],
    ['to nothing', 'a\nb\n', ''],
    ['no break at the end', 'a\nb', 'a\nc'],
    ['a break at the end', 'a\nb', 'a\nb\n'],
    ['other breaks', 'a\nb\n', 'a\r\nb\r\n'],
  ];
  it.each(cases)('leads from the old text to the new one: %s', (_, old, now) => {
    expect(applyPatch(old, patchOf(only(old, now)), { autoConvertLineEndings: false })).toBe(now);
  });

  it('holds only the surroundings of a change', () => {
    expect(patchOf(only(text, text.replace('line 20', 'twenty')))).toBe(
      [
        'diff --git a/a.md b/a.md',
        '--- a/a.md',
        '+++ b/a.md',
        '@@ -18,7 +18,7 @@',
        ...[' line 17', ' line 18', ' line 19', '-line 20', '+twenty'],
        ...[' line 21', ' line 22', ' line 23', ''],
      ].join('\n'),
    );
  });

  it('names both files of a new, a deleted and a renamed one', () => {
    const [came] = changes([], [file('a', 'x\n')]);
    expect(patchOf(came!)).toBe(
      'diff --git a/a b/a\nnew file mode 100644\n--- /dev/null\n+++ b/a\n@@ -0,0 +1,1 @@\n+x\n',
    );
    const [gone] = changes([file('a', 'x\n')], []);
    expect(patchOf(gone!)).toBe(
      'diff --git a/a b/a\ndeleted file mode 100644\n--- a/a\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-x\n',
    );
    const [moved] = changes([file('a', 'x\n')], [file('b', 'x\n')]);
    expect(patchOf(moved!)).toBe('diff --git a/a b/b\nrename from a\nrename to b\n');
  });
});

describe('the start of a long change', () => {
  it('is cut after some lines and counts what is left', () => {
    const now = Array.from({ length: 1000 }, (_, i) => `new ${i}`).join('\n');
    const change = only(LINES.join('\n'), now);
    const part = startOf(change, 107);
    expect(part.blocks).toEqual([{ from: 0, less: 40, to: 0, plus: 60 }]);
    expect(part.after).toHaveLength(60);
    expect(part.over).toBe(940);
    expect(startOf(change, 5000)).toMatchObject({ over: 0, blocks: change.blocks });
    expect(startOf(change, 0)).toMatchObject({ over: 1040, blocks: [] });
  });

  it('shows of a very long line the place where it changed', () => {
    const long = 'word '.repeat(4000);
    const part = startOf(only(`${long}old end`, `${long}new end`), 100);
    expect(part.before[0]).toMatch(/^… word.*word old end$/);
    expect(part.after[0]).toMatch(/^… word.*word new end$/);
    expect(part.after[0]!.length).toBeLessThan(2000);
  });
});
