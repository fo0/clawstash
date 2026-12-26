import { describe, expect, it } from 'vitest';
import type { AnswerRow } from '../../../knowledge-types';
import { readRow, tipOf } from '../answer';

const row = (head: string[], cells: string[]): AnswerRow => ({
  ...{ id: 'a1', name: 'Updates', sign: 'Updates', file: 'log.md', line: 4, section: '' },
  ...{ head, cells, updated: '2026-12-01T00:00:00Z', ended: false },
});

describe('an answer row', () => {
  it('shows the old and the new value and where it runs', () => {
    const line = readRow(
      row(['Service', 'Host', 'Before', 'Now'], ['caddy', 'web-01', '2.10.0', '2.11.1']),
      'caddy',
      true,
    );
    expect(line.name).toBe('caddy');
    expect(line.pair).toEqual({ old: '2.10.0', now: '2.11.1' });
    expect(line.cells).toEqual([{ text: 'web-01', label: '', look: 'where' }]);
  });

  it('reads old and new from one cell', () => {
    const { pair } = readRow(row(['', 'Version'], ['caddy', '2.10.0 → 2.11.1']), 'caddy', true);
    expect(pair).toEqual({ old: '2.10.0', now: '2.11.1' });
  });

  it('has no pair when only one side is there', () => {
    const cells = ['caddy', '', '2.11.1'];
    expect(readRow(row(['Service', 'Before', 'Now'], cells), 'caddy', true).pair).toBeNull();
  });

  it('puts the cell first that the other words ask for', () => {
    const { cells } = readRow(
      row(['Service', 'Address', 'Memory'], ['caddy', '192.0.2.5:443', '64 MB']),
      'caddy memory',
      true,
    );
    expect(cells.map(({ text }) => text)).toEqual(['64 MB', '192.0.2.5:443']);
    expect(cells[0]).toMatchObject({ label: 'Memory', look: 'strong' });
  });

  it('takes no date for a version', () => {
    const { cells } = readRow(row(['Service', 'Seen'], ['caddy', '01.12.2026']), 'caddy', true);
    expect(cells).toEqual([{ text: '01.12.2026', label: 'Seen', look: 'plain' }]);
  });

  it('says everything in the tooltip', () => {
    expect(tipOf(row(['Service', 'Host'], ['caddy', 'web-01']))).toBe(
      'Service: caddy\nHost: web-01\n\nUpdates\nlog.md:4',
    );
  });
});
