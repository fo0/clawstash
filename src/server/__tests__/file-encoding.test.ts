import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import {
  base64DecodedSize,
  binaryContentType,
  canonicalBase64,
  fileSizeSql,
  isValidBase64,
  normalizeFileInput,
} from '../file-encoding';
import {
  CreateStashSchema,
  ImportStashFileRowSchema,
  ImportStashVersionFileRowSchema,
  UpdateStashSchema,
  formatZodError,
} from '../validation';
import { FileInputSchema } from '../tool-defs';

describe('isValidBase64', () => {
  it.each(['', 'QQ==', 'QUI=', 'QUJD', 'QQ', 'QUI', 'QUJD\nRA==', ' QUJD\r\n\tRA== '])(
    'accepts %j',
    (value) => {
      expect(isValidBase64(value)).toBe(true);
    },
  );

  it.each([
    ['foreign character', 'QU*D'],
    ['URL-safe alphabet', 'QU-_'],
    ['one dangling character', 'QUJDR'],
    ['padding inside', 'QQ==QUJD'],
    ['too much padding', 'Q==='],
    ['partial padding', 'QQ='],
    ['data-URL prefix', 'data:image/png;base64,QUJD'],
  ])('rejects %s', (_label, value) => {
    expect(isValidBase64(value)).toBe(false);
  });
});

describe('canonicalBase64 / sizes', () => {
  it('strips whitespace and adds padding', () => {
    expect(canonicalBase64('QQ')).toBe('QQ==');
    expect(canonicalBase64('QU\nJD\r\nRA')).toBe('QUJDRA==');
  });

  it('throws instead of silently dropping invalid characters', () => {
    expect(() => canonicalBase64('QU*D')).toThrow(/not valid base64/);
  });

  it('computes the decoded size for padded and unpadded input, in JS and SQL alike', () => {
    const raw = new Database(':memory:');
    for (const bytes of [0, 1, 2, 3, 4, 5, 100, 1001]) {
      const buf = Buffer.alloc(bytes, 7);
      for (const content of [buf.toString('base64'), buf.toString('base64').replace(/=+$/, '')]) {
        expect(base64DecodedSize(content)).toBe(bytes);
        const row = raw
          .prepare(
            `SELECT ${fileSizeSql()} AS size FROM (SELECT ? AS content, 'base64' AS encoding)`,
          )
          .get(content) as { size: number };
        expect(row.size).toBe(bytes);
      }
    }
    const text = raw
      .prepare(
        `SELECT ${fileSizeSql()} AS size FROM (SELECT 'ab==' AS content, 'utf8' AS encoding)`,
      )
      .get() as { size: number };
    expect(text.size).toBe(4);
    raw.close();
  });
});

describe('normalizeFileInput', () => {
  it('keeps text defaults and the explicit attachment flag', () => {
    expect(normalizeFileInput({ filename: 'a.py', content: 'x' })).toEqual({
      filename: 'a.py',
      content: 'x',
      language: 'python',
      attachment: false,
      encoding: 'utf8',
    });
    expect(
      normalizeFileInput({ filename: 'a.py', content: 'x', attachment: true }).attachment,
    ).toBe(true);
  });

  it('forces attachment for base64 and keeps an explicit language only', () => {
    expect(
      normalizeFileInput({ filename: 'a.json', content: 'e30', encoding: 'base64' }),
    ).toMatchObject({ attachment: true, content: 'e30=', language: '' });
    expect(
      normalizeFileInput({
        filename: 'a.json',
        content: 'e30=',
        encoding: 'base64',
        language: 'json',
      }).language,
    ).toBe('json');
  });
});

describe('binaryContentType', () => {
  it.each([
    ['shot.PNG', 'image/png'],
    ['a.jpg', 'image/jpeg'],
    ['a.jpeg', 'image/jpeg'],
    ['a.gif', 'image/gif'],
    ['a.webp', 'image/webp'],
    ['doc.pdf', 'application/pdf'],
    ['a.zip', 'application/zip'],
    ['a.tar.gz', 'application/gzip'],
    ['a.tar', 'application/x-tar'],
    ['a.json', 'application/json'],
    ['a.txt', 'text/plain'],
    ['logo.svg', 'application/octet-stream'],
    ['a.html', 'application/octet-stream'],
    ['Makefile', 'application/octet-stream'],
  ])('%s → %s', (filename, type) => {
    expect(binaryContentType(filename)).toBe(type);
  });
});

describe('file encoding validation (REST, MCP, import)', () => {
  const garbage = { filename: 'x.png', content: 'not base64!', encoding: 'base64' as const };

  it('REST create / update reject malformed base64 with a pointed message', () => {
    const created = CreateStashSchema.safeParse({ files: [garbage] });
    expect(created.success).toBe(false);
    if (!created.success) {
      expect(formatZodError(created.error)).toMatch(
        /^files\[0\]\.content: Content is not valid base64/,
      );
    }
    expect(UpdateStashSchema.safeParse({ files: [garbage] }).success).toBe(false);
  });

  it('REST accepts valid base64, attachment flags and rejects unknown encodings', () => {
    const ok = CreateStashSchema.safeParse({
      files: [
        { filename: 'a.png', content: 'QUJD\nRA==', encoding: 'base64' },
        { filename: 'b.md', content: '# x', attachment: true, encoding: 'utf8' },
      ],
    });
    expect(ok.success).toBe(true);
    expect(
      CreateStashSchema.safeParse({ files: [{ filename: 'a', content: 'x', encoding: 'hex' }] })
        .success,
    ).toBe(false);
    expect(
      CreateStashSchema.safeParse({ files: [{ filename: 'a', content: 'x', attachment: 'yes' }] })
        .success,
    ).toBe(false);
  });

  it('text content is never checked as base64', () => {
    expect(
      CreateStashSchema.safeParse({ files: [{ filename: 'a.md', content: 'not base64!' }] })
        .success,
    ).toBe(true);
  });

  it('MCP file schema applies the same rule', () => {
    expect(FileInputSchema.safeParse(garbage).success).toBe(false);
    expect(
      FileInputSchema.safeParse({ filename: 'x.png', content: 'QUJD', encoding: 'base64' }).success,
    ).toBe(true);
  });

  it('import rows accept the new columns and reject malformed base64', () => {
    const row = { id: 'f', stash_id: 's', filename: 'x.png', content: 'QUJD', sort_order: 0 };
    expect(ImportStashFileRowSchema.safeParse(row).success).toBe(true);
    expect(
      ImportStashFileRowSchema.safeParse({
        ...row,
        attachment: 1,
        encoding: 'base64',
        updated_at: '',
      }).success,
    ).toBe(true);
    expect(
      ImportStashFileRowSchema.safeParse({ ...row, content: '***', encoding: 'base64' }).success,
    ).toBe(false);
    expect(
      ImportStashVersionFileRowSchema.safeParse({
        id: 'vf',
        version_id: 'v',
        filename: 'x.png',
        content: '***',
        encoding: 'base64',
      }).success,
    ).toBe(false);
  });
});
