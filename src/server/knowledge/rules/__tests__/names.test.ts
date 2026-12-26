import { describe, expect, it } from 'vitest';
import { seriesOf, splitName } from '../names';

describe('splitName', () => {
  it.each([
    ['Caddy — Reverse proxy', 'Caddy', 'Reverse proxy'],
    ['Caddy – Reverse proxy', 'Caddy', 'Reverse proxy'],
    ['Caddy · Reverse proxy', 'Caddy', 'Reverse proxy'],
    ['Caddy - Reverse proxy', 'Caddy', 'Reverse proxy'],
    ['Caddy | Reverse proxy', 'Caddy', 'Reverse proxy'],
    ['Caddy: Reverse proxy', 'Caddy', 'Reverse proxy'],
    ['Caddy (reverse proxy)', 'Caddy', 'reverse proxy'],
    ['Caddy [test]', 'Caddy', 'test'],
    ['Caddy (proxy) — Test host', 'Caddy', 'proxy — Test host'],
    ['Caddy — Setup (short)', 'Caddy', 'Setup (short)'],
    ['Caddy (a (b)) c', 'Caddy', 'a (b) c'],
    ['Caddy (not closed', 'Caddy', 'not closed'],
    ['  Caddy \t —\n Proxy ', 'Caddy', 'Proxy'],
    ['Reverse-proxy 10:30 setup', 'Reverse-proxy 10:30 setup', ''],
    ['Notes — Part 1 — Part 2', 'Notes', 'Part 1 — Part 2'],
    ['Backup plan [archived]', 'Backup plan', ''],
    ['Backup — Plan [Deprecated] ', 'Backup', 'Plan'],
    ['[archived]', '[archived]', ''],
    ['(draft) Plan', '(draft) Plan', ''],
    ['🚀 Launch: étape', '🚀 Launch', 'étape'],
    ['バックアップ — 計画', 'バックアップ', '計画'],
    ['', '', ''],
  ])('%j', (name, head, rest) => {
    expect(splitName(name)).toEqual([head, rest]);
  });
});

describe('seriesOf', () => {
  it.each([
    ['Report 2026-12-23', 'report #', 20261223],
    ['Report 23.12.2026', 'report #', 20261223],
    ['Report 3.1.2026', 'report #', 20260103],
    ['Report 23.12.', 'report #', 1223],
    ['Report Dec 23, 2026', 'report #', 20261223],
    ['Report December 23, 2026', 'report #', 20261223],
    ['Report 23 Dec 2026', 'report #', 20261223],
    ['Report Dec 2026', 'report #', 20261200],
    ['Report 2026-12', 'report #', 20261200],
    ['Report (2026-12-23) — host', 'report (#) — host', 20261223],
    ['report_2026-12-23.md', 'report_#.md', 20261223],
    ['backup-2026-12-23-full', 'backup-#-full', 20261223],
    ['Week 2026-12-01 to 2026-12-07', 'week # to #', 20261201],
    ['Report  2026-12-23 [archived]', 'report #', 20261223],
    ['Concept v2', 'concept v#', 2_000_000],
    ['Concept v10', 'concept v#', 10_000_000],
    ['Caddy v2.11.9 notes', 'caddy v# notes', 2_011_009],
    ['Concept v2 2026-12-23', 'concept v2 #', 20261223],
  ])('%j', (name, key, date) => {
    expect(seriesOf(name)).toEqual({ key, date });
  });

  it.each([
    ['Caddy'],
    ['Caddy 2.11.9'],
    ['Host 192.0.2.10'],
    ['Report 2026-13-01'],
    ['Report 2026-12-99'],
    ['Release 2026-11b'],
    ['Marketing 2026'],
    ['Ticket 0815-12'],
    ['Report 45.17.'],
    ['mv2 setup'],
    [''],
  ])('%j has none', (name) => {
    expect(seriesOf(name)).toBeNull();
  });

  it('sorts version numbers as numbers', () => {
    const dates = ['Plan v2', 'Plan v2.1', 'Plan v10'].map((name) => seriesOf(name)!.date);
    expect([...dates].sort((a, b) => a - b)).toEqual(dates);
  });

  it('takes composed and decomposed accents for the same name', () => {
    const name = 'Café 2026-12-23';
    expect(seriesOf(name.normalize('NFD'))).toEqual(seriesOf(name.normalize('NFC')));
  });
});
