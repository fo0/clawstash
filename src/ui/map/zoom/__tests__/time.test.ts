import { describe, expect, it } from 'vitest';
import { nameOf, SPANS } from '../../span';
import { daysAt, LAST, partOf, timeAt } from '../time';

const levelOf = (span: string) => SPANS.indexOf(span);

describe('the time in the control', () => {
  it('has the name of a level on it', () => {
    expect(SPANS.map((_, level) => timeAt(level))).toEqual(SPANS.map(nameOf));
    expect([timeAt(0), timeAt(levelOf('365')), timeAt(LAST)]).toEqual(['All', '1 year', '1 day']);
  });

  it('runs along between two levels, even parts of the time for even steps', () => {
    const from = levelOf('60');
    expect(daysAt(from + 0.5)).toBeCloseTo(Math.sqrt(60 * 45));
    expect([0.25, 0.5, 0.75].map((part) => timeAt(from + part))).toEqual([
      ...['56 days', '52 days', '48 days'],
    ]);
    expect(timeAt(levelOf('730') + 0.4)).toBe('1.5 years');
    expect(timeAt(LAST - 0.1)).toBe('1 day');
  });

  it('never runs backwards', () => {
    const days = Array.from({ length: LAST * 50 + 1 }, (_, n) => daysAt(n / 50));
    expect(days.every((it, n) => n === 0 || it < days[n - 1]!)).toBe(true);
  });
});

it('knows when the edge of the time passes a date', () => {
  const now = Date.parse('2026-12-20T10:00:00.000Z');
  const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const level = levelOf('60');
  expect([80, 60, Math.sqrt(60 * 45), 45, 3].map((days) => partOf(level, ago(days), now))).toEqual([
    ...[0, 0, expect.closeTo(0.5), 1, 1],
  ]);
});
