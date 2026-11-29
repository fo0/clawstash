import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_COLLAPSE_PREF_KEY,
  DEFAULT_AUTO_COLLAPSE_LINES,
  autoCollapsedFileIds,
  carryCollapsedFileIds,
  exceedsLineCount,
  getAutoCollapseLines,
  setAutoCollapseLines,
  stepAutoCollapseLines,
} from '../auto-collapse';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('exceedsLineCount', () => {
  it('counts lines, ignoring one trailing newline', () => {
    expect(exceedsLineCount('a\nb\nc', 3)).toBe(false);
    expect(exceedsLineCount('a\nb\nc\n', 3)).toBe(false);
    expect(exceedsLineCount('a\nb\nc\nd', 3)).toBe(true);
    expect(exceedsLineCount('', 0)).toBe(false);
    expect(exceedsLineCount('x', 0)).toBe(true);
  });

  it('counts blank lines', () => {
    expect(exceedsLineCount('a\n\n\nb', 3)).toBe(true);
  });
});

describe('autoCollapsedFileIds', () => {
  const f = (id: string, content: string, extra = {}) => ({
    id,
    filename: `${id}.txt`,
    content,
    ...extra,
  });

  it('returns the files over the threshold', () => {
    const ids = autoCollapsedFileIds([f('a', '1\n2\n3'), f('b', '1\n2')], 2);
    expect([...ids]).toEqual(['a']);
  });

  it('returns nothing at 0 (off)', () => {
    expect(autoCollapsedFileIds([f('a', '1\n2\n3')], 0).size).toBe(0);
  });

  it('skips attachments and base64 files', () => {
    const ids = autoCollapsedFileIds(
      [f('a', '1\n2\n3', { attachment: true }), f('b', '1\n2\n3', { encoding: 'base64' })],
      1,
    );
    expect(ids.size).toBe(0);
  });
});

describe('auto-collapse preference', () => {
  it('defaults to 250 and round-trips a saved value', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(getAutoCollapseLines()).toBe(DEFAULT_AUTO_COLLAPSE_LINES);
    setAutoCollapseLines(400);
    expect(localStorage.getItem(AUTO_COLLAPSE_PREF_KEY)).toBe('400');
    expect(getAutoCollapseLines()).toBe(400);
    setAutoCollapseLines(0);
    expect(getAutoCollapseLines()).toBe(0);
  });

  it('falls back to the default for garbage and negative values', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, 'lots');
    expect(getAutoCollapseLines()).toBe(DEFAULT_AUTO_COLLAPSE_LINES);
    localStorage.setItem(AUTO_COLLAPSE_PREF_KEY, '-5');
    expect(getAutoCollapseLines()).toBe(DEFAULT_AUTO_COLLAPSE_LINES);
  });

  it('survives storage that throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(getAutoCollapseLines()).toBe(DEFAULT_AUTO_COLLAPSE_LINES);
    expect(() => setAutoCollapseLines(10)).not.toThrow();
  });
});

describe('stepAutoCollapseLines', () => {
  it('moves through the preset steps', () => {
    expect(stepAutoCollapseLines(250, 1)).toBe(300);
    expect(stepAutoCollapseLines(250, -1)).toBe(200);
    expect(stepAutoCollapseLines(50, -1)).toBe(0);
    expect(stepAutoCollapseLines(0, -1)).toBe(0);
    expect(stepAutoCollapseLines(10000, 1)).toBe(10000);
  });

  it('snaps an off-grid value to its neighbours', () => {
    expect(stepAutoCollapseLines(260, 1)).toBe(300);
    expect(stepAutoCollapseLines(260, -1)).toBe(250);
  });
});

describe('carryCollapsedFileIds', () => {
  const f = (id: string, filename: string, lines = 1) => ({
    id,
    filename,
    content: Array.from({ length: lines }, () => 'x').join('\n'),
  });

  it('carries choices over by filename when the ids change', () => {
    const prevFiles = [f('1', 'a.txt', 10), f('2', 'b.txt', 10)];
    const next = carryCollapsedFileIds(
      new Set(['2']),
      prevFiles,
      [f('3', 'a.txt', 10), f('4', 'b.txt', 10), f('5', 'c.txt', 10)],
      5,
    );
    expect([...next].sort()).toEqual(['4', '5']);
  });

  it('returns the same set when nothing changed', () => {
    const files = [f('1', 'a.txt', 10)];
    const prev = new Set(['1']);
    expect(carryCollapsedFileIds(prev, files, [...files], 5)).toBe(prev);
  });
});
