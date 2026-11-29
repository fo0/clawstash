// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readImportedFiles, sanitizeImportedFilename } from '../file-import';

describe('sanitizeImportedFilename', () => {
  it('reduces a dropped folder path to its basename', () => {
    expect(sanitizeImportedFilename('src/server/db.ts')).toBe('db.ts');
    expect(sanitizeImportedFilename('C:\\tmp\\notes.md')).toBe('notes.md');
  });

  it('strips the character classes the server rejects', () => {
    // `..` and control characters both fail isValidFilename() server-side.
    expect(sanitizeImportedFilename('a..b.txt')).toBe('a.b.txt');
    expect(sanitizeImportedFilename(`bad${String.fromCharCode(10)}name.txt`)).toBe('badname.txt');
  });

  it('never returns an empty name and honours the length cap', () => {
    expect(sanitizeImportedFilename('/')).toBe('untitled.txt');
    expect(sanitizeImportedFilename('a'.repeat(300))).toHaveLength(255);
  });

  it('does not split a surrogate pair at the length cap', () => {
    // 254 ASCII chars + an emoji (2 UTF-16 units) straddles the 255 cap.
    const name = sanitizeImportedFilename(`${'a'.repeat(254)}\u{1F600}.txt`);
    expect(name).toBe('a'.repeat(254));
    expect(name).not.toMatch(/[\uD800-\uDFFF]/);
  });
});

describe('readImportedFiles', () => {
  const file = (name: string, content: string) => new File([content], name);

  it('reads text files into editor rows', async () => {
    const res = await readImportedFiles([file('a.ts', 'export const a = 1;')], 1024);
    expect(res.skipped).toEqual([]);
    expect(res.files).toEqual([
      {
        filename: 'a.ts',
        content: 'export const a = 1;',
        language: '',
        attachment: false,
        encoding: 'utf8',
      },
    ]);
  });

  it('reads binary files as base64 attachments instead of refusing them', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    const res = await readImportedFiles([new File([bytes], 'logo.png')], 1024);
    expect(res.skipped).toEqual([]);
    expect(res.files).toEqual([
      {
        filename: 'logo.png',
        content: 'iVBORwD/',
        language: '',
        attachment: true,
        encoding: 'base64',
      },
    ]);
  });

  it('marks text files as attachments only when asked to', async () => {
    const res = await readImportedFiles([file('notes.md', '# hi')], 1024, { attachment: true });
    expect(res.files[0]).toMatchObject({ attachment: true, encoding: 'utf8', content: '# hi' });
  });

  it('skips oversized files, naming each reason', async () => {
    const res = await readImportedFiles(
      [file('big.txt', 'x'.repeat(50)), new File([new Uint8Array(9).fill(0)], 'blob.bin')],
      10,
    );
    expect(res.files).toEqual([]);
    expect(res.skipped).toHaveLength(2);
    expect(res.skipped[0]).toContain('big.txt');
    // 9 bytes are 12 base64 characters — over a 10-character limit.
    expect(res.skipped[1]).toContain('blob.bin');
    expect(res.skipped[1]).toContain('as base64');
  });

  it('caps how many files one import may add', async () => {
    const picked = [file('a.txt', 'a'), file('b.txt', 'b'), file('c.txt', 'c')];
    const res = await readImportedFiles(picked, 1024, { maxFiles: 2 });
    expect(res.files.map((f) => f.filename)).toEqual(['a.txt', 'b.txt']);
    expect(res.skipped).toEqual(['1 more file — at most 2 per import.']);
  });
});
