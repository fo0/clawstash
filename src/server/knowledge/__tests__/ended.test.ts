import { describe, it, expect } from 'vitest';
import { ClawStashDB } from '../../db';
import { endedSql, hasEndedName, stripEndedMark } from '../ended';

const NAMES: [name: string, ended: boolean][] = [
  ['Caddy [archived]', true],
  ['Caddy [Archiviert]', true],
  ['Caddy [DEPRECATED]  ', true],
  ['Caddy [obsolete]\n', true],
  ['Caddy[veraltet]', true],
  ['[archived]', true],
  ['Caddy', false],
  ['Caddy archived', false],
  ['Caddy (archived)', false],
  ['[archived] Caddy', false],
  ['Caddy [archived] 2', false],
  ['Caddy [not archived]', false],
  ['Caddy [arch_ved]', false],
  ['', false],
];

describe('ended stashes', () => {
  it.each(NAMES)('%j by its name: %s', (name, ended) => {
    const db = new ClawStashDB(':memory:');
    const { id } = db.createStash({ name, files: [{ filename: 'a', content: '' }] });
    const sql = db.knowledge.db.prepare(`SELECT ${endedSql('x')} FROM stashes x WHERE x.id = ?`);
    expect([hasEndedName(name), sql.pluck().get(id)]).toEqual([ended, ended ? 1 : 0]);
    db.close();
  });

  it('are also the archived and the replaced ones, not those that replace', () => {
    const db = new ClawStashDB(':memory:');
    const [plain, archived, replaced, next] = ['plain', 'archived', 'replaced', 'next'].map(
      (name) => db.createStash({ name, files: [{ filename: 'a', content: '' }] }).id,
    );
    db.archiveStash(archived, true);
    db.setStashNotes(next, {
      links: [
        { to: replaced, as: 'replaces' },
        { to: plain, as: 'see' },
      ],
    });
    const names = db.knowledge.db
      .prepare(`SELECT s.name FROM stashes s WHERE ${endedSql('s')} ORDER BY s.name`)
      .pluck()
      .all();
    expect(names).toEqual(['archived', 'replaced']);
    const all = [plain, archived, replaced, next];
    expect(db.knowledge.links.ended(all)).toEqual(new Set([replaced]));
    expect(db.knowledge.links.ended([plain, next])).toEqual(new Set());
    db.close();
  });

  it('lose the mark, and only that', () => {
    expect(stripEndedMark('Caddy  [archived] ')).toBe('Caddy');
    expect(stripEndedMark('Caddy [v2]')).toBe('Caddy [v2]');
  });
});
