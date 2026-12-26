// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { TokenListItem } from '../../../types';
import { tokenCare } from '../../app/useCare';
import { promptFor, sorted, termOf } from '../tokenWords';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const token = (label: string, expiresAt: string | null): TokenListItem => ({
  id: label,
  label,
  tokenPrefix: 'cs_0000',
  scopes: ['read'],
  createdAt: '2027-01-01T12:00:00Z',
  expiresAt,
});

describe('when a token ends', () => {
  it.each([
    [null, 'none', 'No end'],
    ['2027-01-09T12:00:00Z', 'ended', /^Ended /],
    ['no date', 'ended', /^Ended/],
    ['2027-01-15T12:00:00Z', 'soon', '5 days left'],
    ['2027-06-01T12:00:00Z', 'later', /^until /],
  ])('%s is %s', (expiresAt, state, text) => {
    const [{ end }] = sorted([token('a', expiresAt)], NOW);
    expect(end.state).toBe(state);
    expect(end.text).toMatch(text);
  });

  it('puts what needs a look first', () => {
    const tokens = [
      token('open', null),
      token('later', '2027-06-01T12:00:00Z'),
      token('ended', '2027-01-02T12:00:00Z'),
      token('in 9 days', '2027-01-19T12:00:00Z'),
      token('in 3 days', '2027-01-13T12:00:00Z'),
    ];
    expect(sorted(tokens, NOW).map((it) => it.token.label)).toEqual([
      'in 3 days',
      'in 9 days',
      'ended',
      'open',
      'later',
    ]);
  });
});

it('leaves out one that has been renewed, as the top bar does', () => {
  const old = token('nightly', '2027-01-15T12:00:00Z');
  const next = { ...old, id: 'next', createdAt: '2027-01-10T11:00:00Z', expiresAt: null };
  const state = (...tokens: TokenListItem[]) =>
    sorted(tokens, NOW).find((it) => it.token === old)?.end.state;
  expect(state(old, next)).toBe('later');
  expect(tokenCare([old, next], NOW)).toBeNull();
  // Another use, or no longer than the old one: still to be done.
  for (const other of [
    { ...next, label: 'other' },
    { ...next, scopes: ['read' as const, 'write' as const] },
    { ...next, expiresAt: '2027-01-12T12:00:00Z' },
    { ...next, createdAt: '2026-01-01T12:00:00Z' },
  ]) {
    expect(state(old, other)).toBe('soon');
    expect(tokenCare([old, other], NOW)).not.toBeNull();
  }
});

it('renews for as long as the token was made for, within what the server takes', () => {
  expect(termOf(token('a', null))).toBeNull();
  expect(termOf(token('a', '2027-01-31T12:00:00Z'))).toBe(30);
  expect(termOf(token('a', '2027-01-01T13:00:00Z'))).toBe(1);
  expect(termOf(token('a', '2127-01-01T12:00:00Z'))).toBe(3650);
  expect(termOf(token('a', 'no date'))).toBeNull();
});

it('writes the token and its real scopes into the prompt', () => {
  const made = { id: '1', token: 'cs_$&secret', label: 'a', expiresAt: null };
  const prompt = promptFor({ ...made, scopes: ['read', 'mcp'] });
  expect(prompt).toContain('cs_$&secret');
  expect(prompt).toContain('(scopes: read, mcp)');
  expect(prompt).not.toContain('(scopes: read, write');
});
