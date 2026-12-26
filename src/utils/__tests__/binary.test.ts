import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { contentSize, fileSizeSql } from '../../server/file-encoding';
import {
  bytesToBase64,
  decodeTextBytes,
  fileDataSize,
  hasTextExtension,
  readFileForStash,
  toBinaryFile,
  toTextFile,
} from '../binary';

// #805: an HTML file saved as UTF-16 (Windows / PowerShell) or as
// Windows-1252 (German umlauts) was stored as a base64 attachment because
// only strict UTF-8 without NUL bytes counted as text.

const HTML = '<p>Grüße aus Köln</p>';

function utf16le(text: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) & 0xff;
    out[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return out;
}

function utf16be(text: string): Uint8Array<ArrayBuffer> {
  const le = utf16le(text);
  const out = new Uint8Array(le.length);
  for (let i = 0; i < le.length; i += 2) {
    out[i] = le[i + 1]!;
    out[i + 1] = le[i]!;
  }
  return out;
}

/** Latin-1 bytes — identical to Windows-1252 for the characters used here. */
function latin1(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

describe('decodeTextBytes', () => {
  it('decodes plain UTF-8', () => {
    expect(decodeTextBytes(new TextEncoder().encode(HTML), 'page.html')).toBe(HTML);
    expect(decodeTextBytes(new TextEncoder().encode(HTML))).toBe(HTML);
  });

  it('strips a UTF-8 BOM', () => {
    const bytes = concat(new Uint8Array([0xef, 0xbb, 0xbf]), new TextEncoder().encode(HTML));
    expect(decodeTextBytes(bytes, 'page.html')).toBe(HTML);
  });

  it('decodes UTF-16 LE and BE with a BOM, whatever the extension', () => {
    const le = concat(new Uint8Array([0xff, 0xfe]), utf16le(HTML));
    const be = concat(new Uint8Array([0xfe, 0xff]), utf16be(HTML));
    expect(decodeTextBytes(le, 'page.html')).toBe(HTML);
    expect(decodeTextBytes(be, 'page.html')).toBe(HTML);
    expect(decodeTextBytes(le)).toBe(HTML);
  });

  it('refuses a UTF-16 BOM followed by data that is not text', () => {
    // Odd length: not valid UTF-16.
    expect(decodeTextBytes(new Uint8Array([0xff, 0xfe, 0x41]), 'a.bin')).toBeNull();
    // Decodes, but to U+0000 — binary data that starts with FF FE.
    expect(decodeTextBytes(new Uint8Array([0xff, 0xfe, 0x00, 0x00]), 'a.bin')).toBeNull();
  });

  it('decodes Windows-1252 for a known text extension', () => {
    const bytes = latin1(HTML);
    expect(decodeTextBytes(bytes, 'page.html')).toBe(HTML);
    expect(decodeTextBytes(bytes, 'PAGE.HTM')).toBe(HTML);
    // 0x80 is the euro sign in Windows-1252, not a C1 control.
    expect(decodeTextBytes(new Uint8Array([0x80, 0x20, 0x35]), 'price.txt')).toBe('€ 5');
  });

  it('refuses invalid UTF-8 without a known text extension', () => {
    expect(decodeTextBytes(latin1(HTML), 'page.bin')).toBeNull();
    expect(decodeTextBytes(latin1(HTML), 'Makefile')).toBeNull();
    expect(decodeTextBytes(latin1(HTML))).toBeNull();
  });

  it('refuses bytes with a NUL, even under a text extension', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    expect(decodeTextBytes(png, 'logo.png')).toBeNull();
    expect(decodeTextBytes(png, 'logo.html')).toBeNull();
  });
});

describe('hasTextExtension', () => {
  it('matches the last extension, case-insensitively', () => {
    expect(hasTextExtension('a.tar.MD')).toBe(true);
    expect(hasTextExtension('a.md.png')).toBe(false);
    expect(hasTextExtension(' page.html  ')).toBe(true);
    expect(hasTextExtension('noext')).toBe(false);
    expect(hasTextExtension(undefined)).toBe(false);
  });
});

describe('readFileForStash', () => {
  it('keeps a Windows-1252 HTML file as text, using the File name', async () => {
    const read = await readFileForStash(new File([latin1(HTML)], 'page.html'));
    expect(read).toEqual({ content: HTML, encoding: 'utf8' });
  });

  it('uses an explicit filename for a bare Blob', async () => {
    const blob = new Blob([latin1(HTML)]);
    expect((await readFileForStash(blob)).encoding).toBe('base64');
    expect(await readFileForStash(blob, 'page.html')).toEqual({ content: HTML, encoding: 'utf8' });
  });

  it('stores binary bytes as base64', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    expect(await readFileForStash(new File([bytes], 'logo.png'))).toEqual({
      content: 'iVBORwD/',
      encoding: 'base64',
    });
  });
});

describe('toTextFile / toBinaryFile', () => {
  const base = { filename: 'page.html', language: '', attachment: true };

  it('decodes a base64 file into a rendered text file', () => {
    const file = { ...base, content: bytesToBase64(latin1(HTML)), encoding: 'base64' as const };
    expect(toTextFile(file)).toEqual({
      ...base,
      content: HTML,
      encoding: 'utf8',
      attachment: false,
    });
  });

  it('returns null for bytes that are not text or for broken base64', () => {
    expect(
      toTextFile({ ...base, filename: 'logo.png', content: 'iVBORwD/', encoding: 'base64' }),
    ).toBeNull();
    expect(toTextFile({ ...base, content: '%%%', encoding: 'base64' })).toBeNull();
  });

  it('encodes text as UTF-8 base64 and makes it an attachment', () => {
    const binary = toBinaryFile({ ...base, attachment: false, content: 'ä', encoding: 'utf8' });
    expect(binary).toEqual({ ...base, content: 'w6Q=', encoding: 'base64', attachment: true });
    expect(toTextFile(binary)).toEqual({
      ...base,
      content: 'ä',
      encoding: 'utf8',
      attachment: false,
    });
  });
});

it.each([
  ['plain', 'utf8'],
  ['Grüße — 你好', 'utf8'],
  ['🎉 done', 'utf8'],
  [bytesToBase64(latin1(HTML)), 'base64'],
] as const)('has the size the server lists: %s', (content, encoding) => {
  const db = new Database(':memory:');
  const sql = `SELECT ${fileSizeSql()} FROM (SELECT ? AS content, ? AS encoding)`;
  const listed = db.prepare(sql).pluck().get(content, encoding);
  expect(fileDataSize({ content, encoding })).toBe(listed);
  expect(contentSize(content, encoding)).toBe(listed);
  db.close();
});
