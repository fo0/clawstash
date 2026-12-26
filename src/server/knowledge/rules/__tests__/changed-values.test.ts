import { describe, expect, it } from 'vitest';
import { CAPS } from '../caps';
import { changedValues } from '../changed-values';

const compare = (before: string, after: string, filename = 'a.md', max = 3) =>
  changedValues([{ filename, content: before }], [{ filename, content: after }], max);
/** The change of one line or row, as `label: old → now`. */
const changes = (before: string, after: string, filename?: string) =>
  compare(before, after, filename).values.map(({ label, old, now }) => `${label}: ${old} → ${now}`);
const table = (...rows: string[]) =>
  ['| Service | Version | Port |', '|--|--|--|', ...rows].join('\n');

describe('changedValues', () => {
  it.each([
    [
      'one cell',
      '| Caddy | 2.11.7 | 443 |',
      '| Caddy | 2.11.9 | 443 |',
      ['Caddy: 2.11.7 → 2.11.9'],
    ],
    [
      'two cells of a row',
      '| Proxy | 2.11.7 | 80 |',
      '| Proxy | 2.11.9 | 443 |',
      ['Proxy · Version: 2.11.7 → 2.11.9', 'Proxy · Port: 80 → 443'],
    ],
    [
      'a number in a cell',
      '| Proxy | Caddy 2.11.7 | |',
      '| Proxy | Caddy 2.11.9 | |',
      ['Caddy: 2.11.7 → 2.11.9'],
    ],
    [
      'the same number twice',
      '| Proxy | Caddy 2.11.7 (caddy:2.11.7-alpine) | |',
      '| Proxy | Caddy 2.11.9 (caddy:2.11.9-alpine) | |',
      ['Caddy: 2.11.7 → 2.11.9'],
    ],
    ['two numbers', '| Checks | 2 of 5 | |', '| Checks | 3 of 6 | |', ['Checks: 2 of 5 → 3 of 6']],
    ['words', '| Proxy | open | |', '| Proxy | closed | |', ['Proxy: open → closed']],
    ['a longer text', '| Proxy | a | |', `| Proxy | ${'b'.repeat(41)} | |`, []],
    ['an emptied cell', '| Proxy | 1 | |', '| Proxy | | 2 |', []],
  ])('table: %s', (_what, before, after, expected) => {
    expect(changes(table(before), table(after))).toEqual(expected);
  });

  it.each([
    ['a key', '- **State:** open', '- **State:** closed', ['State: open → closed']],
    [
      'a number in a sentence',
      'The upload limit is 10 MB.',
      'The upload limit is 64 MB.',
      ['limit is: 10 MB → 64 MB'],
    ],
    ['a list item in bold', '* keep **7 d**', '* keep **14 d**', ['keep: 7 d → 14 d']],
    ['a number alone', '# Limit\n\n10', '# Limit\n\n20', ['Limit: 10 → 20']],
    ['ports', 'ports 80:80', 'ports 81:80', ['ports: 80:80 → 81:80']],
    ['two short words before', 'bei uns 16 GB', 'bei uns 61 GB', [': 16 GB → 61 GB']],
    [
      'short words in a section',
      '# Disk\n\nit is 16 GB',
      '# Disk\n\nit is 61 GB',
      ['Disk: 16 GB → 61 GB'],
    ],
    ['a short word before a name', 'the RAM 16 GB', 'the RAM 61 GB', ['RAM: 16 GB → 61 GB']],
    ['a short name', 'S3 16 GB', 'S3 61 GB', ['S3: 16 GB → 61 GB']],
    ['a date', 'Checked on 1.12.2026 by hand', 'Checked on 23.12.2026 by hand', []],
    ['a date without year', 'Stand 1.12. im Test', 'Stand 23.12. im Test', []],
    ['a date in words', 'Updated: Dec 1, 2026', 'Updated: Dec 23, 2026', []],
    ['a date in German', 'Stand: 1. Dezember 2026', 'Stand: 23. Dezember 2026', []],
    ['a time stamp', 'at 2026-12-01T10:00:00Z', 'at 2026-12-23T11:30:00Z', []],
    [
      'a version that looks like a date',
      'on 2.11.17 now',
      'on 2.11.18 now',
      [': 2.11.17 → 2.11.18'],
    ],
    ['the same text', 'a 1', 'a 1 ', []],
  ])('line: %s', (_what, before, after, expected) => {
    expect(changes(before, after)).toEqual(expected);
  });

  it.each([
    ['.env', 'MAX_SIZE=10', 'MAX_SIZE=20', ['MAX_SIZE: 10 → 20']],
    [
      'a.yml',
      'services:\n  image: caddy:2.11.7',
      'services:\n  image: caddy:2.11.9',
      ['image: 2.11.7 → 2.11.9'],
    ],
    ['a.json', '  "limit": 10,', '  "limit": 20,', ['limit: 10 → 20']],
    [
      'a.html',
      '<tr><td>Limit</td><td>10</td></tr>',
      '<tr><td>Limit</td><td>20</td></tr>',
      ['Limit: 10 → 20'],
    ],
  ])('%s', (filename, before, after, expected) => {
    expect(changes(before, after, filename)).toEqual(expected);
  });

  it('skips a place that occurs twice', () => {
    const row = '| Caddy | 1 | |';
    expect(changes(table(row, '| Caddy | 2 | |'), table(row, '| Caddy | 3 | |'))).toEqual([]);
    expect(changes('port: 1\nport: 2', 'port: 1\nport: 3')).toEqual([]);
    expect(changes('- host 1\n- host 2', '- host 0\n- host 1\n- host 2')).toEqual([]);
  });

  it('keeps places in different sections apart', () => {
    const page = (a: number, b: number) => `# One\nport: ${a}\n# Two\nport: ${b}`;
    expect(changes(page(1, 2), page(1, 3))).toEqual(['port: 2 → 3']);
  });

  it('puts rows before keys before lines and counts the rest', () => {
    const page = (n: number) =>
      `line with ${n} in it\nkey: ${n}1\n\n${table(`| Caddy | 2.${n} | ${n}2 |`)}\n`;
    const result = compare(page(1), page(2));
    expect(result.values.map((value) => value.label)).toEqual([
      'Caddy · Version',
      'Caddy · Port',
      'key',
    ]);
    expect(result.more).toBe(1);
    expect(result.place).toEqual({ file: 'a.md', line: 6 });
  });

  it('shows the same change once', () => {
    expect(changes('proxy 2.11.7\nimage 2.11.7', 'proxy 2.11.9\nimage 2.11.9')).toHaveLength(1);
  });

  it('names the first other line when no value changed', () => {
    expect(compare('one\ntwo\nthree', 'one\nzwei\nthree')).toEqual({
      values: [],
      more: 0,
      place: { file: 'a.md', line: 2 },
    });
    expect(compare('one', 'one\ntwo').place).toEqual({ file: 'a.md', line: 1 });
  });

  it('compares files by name', () => {
    const [a, b] = [
      { filename: 'a.md', content: 'port 1' },
      { filename: 'b.md', content: 'port 2' },
    ];
    expect(changedValues([a], [a, b]).place).toEqual({ file: 'b.md', line: 1 });
    expect(changedValues([a, b], [a])).toEqual({ values: [], more: 0, place: null });
    const binary = { filename: 'a.md', encoding: 'base64' };
    expect(
      changedValues([{ ...binary, content: 'AA11' }], [{ ...binary, content: 'AA12' }]),
    ).toEqual({ values: [], more: 0, place: { file: 'a.md', line: 1 } });
  });

  it('compares a limited number of lines', () => {
    const page = (n: number) => `port ${n}\n${'\n'.repeat(CAPS.changedLines)}limit ${n}`;
    expect(changes(page(1), page(2))).toEqual(['port: 1 → 2']);
  });
});
