import { describe, expect, it } from 'vitest';
import type { StashContext, Tie } from '../../../knowledge-types';
import type { AccessLogEntry, Stash } from '../../../types';
import { barsOf, callerOf, csvOf, doingOf, stateSource, writerOf } from '../access';
import { tieRows, whyOf } from '../ties';

const NOW = new Date(2026, 11, 20, 15).getTime();
/** An hour of a day of this December, in the days of the reader. */
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).toISOString();
const entry = (more: Partial<AccessLogEntry> = {}): AccessLogEntry => ({
  id: 'one',
  stash_id: 's',
  source: 'mcp',
  action: 'read',
  timestamp: at(20),
  ...more,
});

describe('a call in words', () => {
  it('names the caller as well as it is known', () => {
    expect(callerOf(entry({ client: 'nightly', user_agent: 'curl/8.5.0' }))).toBe('nightly');
    expect(callerOf(entry({ user_agent: 'curl/8.5.0', ip: '192.0.2.7' }))).toBe('curl/8.5.0');
    expect(callerOf(entry({ ip: '192.0.2.7' }))).toBe('192.0.2.7');
    expect(callerOf(entry())).toBe('');
  });

  it('takes the file out of the action', () => {
    expect(doingOf({ action: 'read_file:a:b.md' })).toEqual({ does: 'read', on: 'a:b.md' });
    expect(doingOf({ action: 'restore_version:3' })).toEqual({ does: 'restore version', on: '3' });
    expect(doingOf({ action: 'update' })).toEqual({ does: 'update', on: '' });
  });
});

describe('the bars', () => {
  it('are 30 days up to today, reads and writes apart in words', () => {
    const calls = [entry(), entry({ action: 'update' }), entry({ timestamp: at(18, 0) })];
    const bars = barsOf([...calls, entry({ timestamp: '2026-10-01T00:00:00.000Z' })], { now: NOW });
    expect(bars).toHaveLength(30);
    expect(bars.map((it) => it.value).filter(Boolean)).toEqual([1, 2]);
    expect(bars.at(-1)?.says).toMatch(/: 1 read, 1 write$/);
    expect(bars.at(-3)?.value).toBe(1);
  });

  it('leave out the days nobody knows when the answer was cut', () => {
    expect(barsOf([entry()], { now: NOW, from: at(18, 9) })).toHaveLength(3);
  });
});

describe('the export', () => {
  it('has the columns it always had, and the caller', () => {
    const rows = csvOf([
      entry({ ip: '192.0.2.7', user_agent: 'a "b", c', client: 'nightly', source: 'api' }),
      entry({ client: '=1+1' }),
    ]).split('\r\n');
    expect(rows[0]).toBe('timestamp,source,action,ip,user_agent,client');
    expect(rows[1]).toBe(`${at(20)},api,read,192.0.2.7,"a ""b"", c",nightly`);
    // A spreadsheet must not calculate what a caller named itself.
    expect(rows[2]).not.toMatch(/,=1\+1$/);
    expect(rows[3]).toBe('');
  });
});

describe('who wrote', () => {
  it('the version is the call of the same moment', () => {
    const write = entry({ action: 'update', timestamp: '2026-12-10T10:00:01.000Z' });
    const log = [entry({ timestamp: '2026-12-10T10:00:00.500Z' }), write];
    expect(writerOf(log, '2026-12-10T10:00:00.000Z')).toBe(write);
    expect(writerOf(log, '2026-12-10T11:00:00.000Z')).toBeUndefined();
  });

  it('the state is said only as far as the log tells it', () => {
    const by = (source: AccessLogEntry['source'], action: string) => entry({ source, action });
    expect(stateSource([])).toBe('');
    expect(stateSource([by('ui', 'read')])).toBe('');
    expect(stateSource([by('ui', 'read'), by('mcp', 'state')])).toBe('Set by an agent');
    expect(stateSource([by('ui', 'state'), by('mcp', 'update')])).toBe('Set by hand');
    expect(stateSource([by('ui', 'update'), by('mcp', 'state')])).toBe('Set by hand or an agent');
  });
});

describe('what belongs together', () => {
  const tie = (id: string, more: Partial<Tie> = {}): Tie => ({
    id,
    name: `The ${id}`,
    sign: id,
    why: 'both on caddy',
    weight: 0.5,
    by: 'text',
    ended: false,
    state: '',
    updated: at(1),
    changed: false,
    ...more,
  });
  const context: StashContext = {
    ready: true,
    related: [tie('a'), tie('b', { by: 'agent', why: 'refers here' }), tie('c')],
    total: 3,
    belongs: { id: 'c', sign: 'c', why: 'names this one' },
    changed: null,
  };
  const links: Stash['links'] = [
    { to: 'a', as: 'replaces', name: 'The a' },
    { to: 'z', as: 'part_of', name: 'The z' },
  ];

  it('starts with what was said, with the word of the link', () => {
    const rows = tieRows({ links } as Stash, context);
    expect(rows.map(({ id, why, said }) => [id, why, said])).toEqual([
      ['a', 'Replaces', true],
      ['z', 'Part of', true],
      ['b', 'Refers here', true],
      ['c', 'names this one', false],
    ]);
  });

  it('shows the links of the stash also before the others are there', () => {
    expect(tieRows({ links } as Stash, null).map(({ id }) => id)).toEqual(['a', 'z']);
    expect(whyOf(context.related[0]!, undefined)).toBe('both on caddy');
  });
});
