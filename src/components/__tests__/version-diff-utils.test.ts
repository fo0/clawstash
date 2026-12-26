import { describe, expect, it } from 'vitest';
import type { FileEncoding } from '../../types';
import { describeBinaryChange, diffBinaryFile, type VersionFile } from '../version-diff-utils';

// Binary (base64) files in a comparison (#802): sizes, never a line diff of
// base64 text.

const file = (content: string, encoding: FileEncoding = 'base64'): VersionFile => ({
  filename: 'a.png',
  content,
  language: '',
  sort_order: 0,
  attachment: encoding === 'base64',
  encoding,
});
const SIX = file('iVBORwD/'); // 6 bytes
const THREE = file('AAAA'); // 3 bytes

describe('a binary file in a comparison', () => {
  it.each([
    ['changed', SIX, THREE, 'modified', 'Binary file changed (old 6 B → new 3 B)'],
    ['added', undefined, SIX, 'added', 'Binary file (6 B)'],
    ['removed', THREE, undefined, 'removed', 'Binary file (3 B)'],
  ])('reports sizes when it was %s', (_, old, now, status, text) => {
    const diff = diffBinaryFile('a.png', old, now);
    expect(diff.status).toBe(status);
    expect(describeBinaryChange(diff)).toBe(text);
  });

  it('is unchanged with the same bytes, modified when a text became binary', () => {
    expect(diffBinaryFile('a.png', SIX, { ...SIX }).status).toBe('unchanged');
    expect(diffBinaryFile('a.png', file('text', 'utf8'), THREE)).toEqual({
      filename: 'a.png',
      status: 'modified',
      binary: { oldSize: 4, newSize: 3 },
    });
    // The same letters, once as text and once as base64.
    expect(diffBinaryFile('a.png', file('AAAA', 'utf8'), THREE).status).toBe('modified');
  });
});
