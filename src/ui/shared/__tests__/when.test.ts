import { describe, expect, it } from 'vitest';
import { ago, agoText, day, daysLeft, full, since } from '../when';

const at = (...parts: [number, number, number, number?, number?]) => new Date(...parts);
const now = at(2026, 11, 26, 10, 12).getTime();
const before = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const DAY = 24 * 60;

describe('when', () => {
  it.each([
    [0.5, 'now'],
    [-5, 'now'],
    [1, '1m'],
    [59, '59m'],
    [60, '1h'],
    [DAY - 1, '23h'],
    [DAY, '1d'],
    [13 * DAY, '13d'],
    [14 * DAY, '2w'],
    [59 * DAY, '8w'],
    [61 * DAY, '2mo'],
    [400 * DAY, '13mo'],
  ])('%s minutes ago is %s', (minutes, text) => {
    expect(ago(before(minutes), now)).toBe(text);
  });

  it('says it in a sentence, without "now ago"', () => {
    expect([agoText(before(0), now), agoText(before(12), now)]).toEqual(['now', '12m ago']);
  });

  it('names a day, with the year only when it is another one', () => {
    expect(day(at(2026, 11, 3).toISOString(), now)).toBe('3 Dec');
    expect(day(at(2025, 0, 31).toISOString(), now)).toBe('31 Jan 2025');
    expect(since(at(2026, 11, 3).toISOString(), now)).toBe('since 3 Dec');
    expect(full(at(2026, 11, 26, 9, 5).toISOString())).toBe('26 Dec 2026, 09:05');
  });

  it('counts the nights until a day', () => {
    expect(daysLeft(at(2026, 11, 31, 0, 1).toISOString(), now)).toBe(5);
    expect(daysLeft(at(2026, 11, 26, 23).toISOString(), now)).toBe(0);
    expect(daysLeft(at(2026, 11, 26, 9).toISOString(), now)).toBe(-1);
    // Over the change to summer time.
    expect(daysLeft(at(2027, 3, 1).toISOString(), at(2027, 2, 20).getTime())).toBe(12);
  });

  it('hands back what is no date', () => {
    expect([ago, agoText, day, full].map((it) => it('soon'))).toEqual(Array(4).fill('soon'));
  });
});
