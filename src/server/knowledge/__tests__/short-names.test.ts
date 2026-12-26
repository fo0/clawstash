import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClawStashDB } from '../../db';
import { shortNames } from '../short-names';
import { randomNumbers } from './map-fixture';

const signs = (...names: string[]) => [
  ...shortNames(names.map((name, i) => ({ id: String(i), name }))).values(),
];
const files = [{ filename: 'a.md', content: '' }];

describe('shortNames', () => {
  it('cuts at the first separator', () => {
    expect(signs('Caddy — reverse proxy (edge)', 'Keycloak: login', 'Backups')).toEqual([
      'Caddy',
      'Keycloak',
      'Backups',
    ]);
  });

  it('drops the mark of an ended stash', () => {
    expect(signs('Backups [archived]')).toEqual(['Backups']);
  });

  it('takes what differs when the start is shared, whatever its case', () => {
    expect(signs('Report — disks — May', 'report — memory', 'Report — disks: June')).toEqual([
      'disks — May',
      'memory',
      'disks: June',
    ]);
  });

  it('takes the next part alone when it is unique and long enough', () => {
    expect(signs('Report — disks — May', 'Report — v2 — May')).toEqual(['disks', 'v2 — May']);
  });

  it('does not take a part that is the start of another name', () => {
    expect(signs('Report — Caddy — May', 'Report — disks', 'Caddy')).toEqual([
      'Caddy — May',
      'disks',
      'Caddy',
    ]);
  });

  it('puts both together where two would still read the same', () => {
    expect(signs('Alpha — Backlog', 'Alpha — Plan', 'Beta — Backlog', 'Beta — Plan B')).toEqual([
      'Alpha · Backlog',
      'Plan',
      'Beta · Backlog',
      'Plan B',
    ]);
  });

  it('leaves equal names equal and names an empty one', () => {
    expect(signs('Notes', 'Notes', '')).toEqual(['Notes', 'Notes', 'Untitled']);
  });
});

describe('ShortNames', () => {
  it('follows the writes of this process', () => {
    const db = new ClawStashDB(':memory:');
    const { names } = db.knowledge;
    const a = db.createStash({ name: 'Report — disks', files }).id;
    expect(names.get(a)).toBe('Report');
    const b = db.createStash({ name: 'Report — memory', files }).id;
    expect([names.get(a), names.get(b)]).toEqual(['disks', 'memory']);
    db.updateStash(b, { name: 'Memory' });
    expect([names.get(a), names.get(b)]).toEqual(['Report', 'Memory']);
    db.restoreStashVersion(b, 1);
    expect(names.get(a)).toBe('disks');
    db.deleteStash(b);
    expect([names.get(a), names.get(b)]).toEqual(['Report', '']);
    const { stashes, stash_files } = db.exportAllData();
    db.importAllData({ stashes: stashes.map((s) => ({ ...s, name: 'Disks' })), stash_files });
    expect(names.get(a)).toBe('Disks');
    db.close();
  });

  it('ends the same after many writes as when all names are read at once', () => {
    const db = new ClawStashDB(':memory:');
    const words = ['Report', 'report', 'Disks', 'Plan', 'v2', 'May', ''];
    const random = randomNumbers(7);
    const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)];
    const name = () => [1, 2, 3].map(() => pick(words)).join(pick([' — ', ': ', ' ']));
    const read = db.knowledge.db.prepare('SELECT id, name FROM stashes');
    const all = () => read.all() as { id: string; name: string }[];
    for (let i = 0; i < 300; i++) {
      const stashes = all();
      const chance = stashes.length < 4 ? 0 : random();
      if (chance < 0.4) db.createStash({ name: name(), files: [] });
      else if (chance < 0.7) db.updateStash(pick(stashes).id, { name: name() });
      else db.deleteStash(pick(stashes).id);
      const now = all();
      const signs = now.map(({ id }) => [id, db.knowledge.names.get(id)]);
      expect(new Map(signs as [string, string][])).toEqual(shortNames(now));
    }
    db.close();
  });

  it('follows the writes of another process', () => {
    const dir = mkdtempSync(join(tmpdir(), 'clawstash-names-'));
    const web = new ClawStashDB(join(dir, 'store.db'));
    const stdio = new ClawStashDB(join(dir, 'store.db'));
    const { id } = web.createStash({ name: 'Report — disks', files });
    expect(web.knowledge.names.get(id)).toBe('Report');
    const other = stdio.createStash({ name: 'Report — memory', files }).id;
    expect(web.knowledge.names.get(id)).toBe('disks');
    stdio.updateStash(other, { name: 'Memory' });
    expect([web.knowledge.names.get(id), web.knowledge.names.get(other)]).toEqual([
      'Report',
      'Memory',
    ]);
    stdio.deleteStash(other);
    expect(web.knowledge.names.get(other)).toBe('');
    web.close();
    stdio.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
