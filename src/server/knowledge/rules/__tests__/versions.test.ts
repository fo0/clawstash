import { describe, expect, it } from 'vitest';
import { isLower, versionsIn } from '../versions';

describe('versionsIn', () => {
  it.each([
    ['Caddy 2.11.7 | v2.11.9', ['2.11.7', 'v2.11.9']],
    ['now on 2.11.9.', ['2.11.9']],
    ['caddy:2.11.9-alpine', ['2.11.9']],
    ['2026.4.1 and 2026-04b', ['2026.4.1', '2026-04b']],
    ['checked on 23.12.2026', []],
    ['192.0.2.10', []],
    ['1.2.3.4.5', []],
    ['2026-12-23', []],
    ['2026-04beta', []],
    ['17.12', []],
    ['', []],
  ])('%j', (text, versions) => {
    expect(versionsIn(text)).toEqual(versions);
  });
});

describe('isLower', () => {
  it.each([
    ['2.11.7', '2.11.9', true],
    ['2.9.0', '2.11.0', true],
    ['v2.11.7', '2.11.9', true],
    ['2.11.9', 'v2.11.9', false],
    ['2.11.9', '2.11.7', false],
    ['2026.4.1', '2026.12.0', true],
    ['2026-04b', '2026-11a', true],
    ['2026-04a', '2026-04b', true],
    ['2.11.7', '2026.4.1', false],
    ['2026-04b', '2026.12.0', false],
    ['23.12.2026', '24.12.2026', false],
    ['none', '2.11.9', false],
  ])('%s < %s: %s', (a, b, lower) => {
    expect(isLower(a, b)).toBe(lower);
  });
});
