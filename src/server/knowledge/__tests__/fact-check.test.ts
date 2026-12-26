import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClawStashDB } from '../../db';
import { writtenVersions } from '../fact-check';

/** What a write says about versions, and which other stashes are behind it. */
let db: ClawStashDB;

const table = (...rows: string[]) => ['| Service | Now |', '|--|--|', ...rows].join('\n');
const file = (content: string, filename = 'a.md') => ({ files: [{ filename, content }] });
const stash = (name: string, content: string, filename?: string) =>
  db.createStash({ name, ...file(content, filename) }).id;
/** Writes a table with a new version and tells what other stashes say. */
const check = (row = '| Caddy | 2.11.9 |') => {
  const id = stash('Update', table(row));
  const rows = db.knowledge.facts.check(id);
  db.deleteStash(id);
  return rows.map(({ name, says, file, line }) => `${name}: ${says} (${file}:${line})`);
};

beforeEach(() => {
  db = new ClawStashDB(':memory:');
  vi.spyOn(db.knowledge.ties, 'compute').mockImplementation(() => {});
});
afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});

describe('check', () => {
  it('names the stash with the place, once with all its things', () => {
    const id = stash('Proxy', 'Runs Caddy 2.11.7.\n\nBehind it Valkey 8.1.1.');
    const written = stash('Update', table('| Caddy | 2.11.9 |', '| Valkey | 8.1.3 |'));
    expect(db.knowledge.facts.check(written)).toEqual([
      { id, name: 'Proxy', says: 'Caddy 2.11.7, Valkey 8.1.1', file: 'a.md', line: 1 },
    ]);
  });

  it.each([
    ['a table', table('| Caddy | 2.11.7 |'), 'a.md:3'],
    ['a table that names it elsewhere', table('| Proxy | Caddy 2.11.7 |'), 'a.md:3'],
    ['a sentence', 'Since 2026-09-08 it runs on `Caddy` 2.11.7.', 'a.md:1'],
    ['a version with a word before', 'Caddy at version 2.11.7', 'a.md:1'],
    ['a step', 'Caddy 2.11.5 → 2.11.7', 'a.md:1'],
  ])('finds %s', (_what, content, place) => {
    stash('Proxy', content);
    expect(check()).toEqual([`Proxy: Caddy 2.11.7 (${place})`]);
  });

  it('finds an image in a compose file and text in a page', () => {
    stash('Compose', 'services:\n  proxy:\n    image: docker.io/x/caddy:2.11.7-alpine', 'c.yml');
    stash('Page', '<style>\n.caddy { a: 2.11.1 }\n</style>\n<p>Caddy <b>2.11.5</b></p>', 'p.html');
    expect(check()).toEqual(['Page: Caddy 2.11.5 (p.html:4)', 'Compose: Caddy 2.11.7 (c.yml:3)']);
  });

  it.each([
    ['the same version', 'Caddy 2.11.9'],
    ['a newer one', 'Caddy 2.12.0'],
    ['a line that also has the new version', 'Caddy went from 2.11.7 to 2.11.9'],
    ['the new version elsewhere', 'Caddy 2.11.9\n\nIt came with Caddy 2.11.5.'],
    ['the new version in a step', 'Caddy 2.11.7 → 2.11.9'],
    ['a dated row', '| Day | What |\n|--|--|\n| 2026-12-14 | Caddy 2.11.7 |'],
    ['a dated line', '- 14.12.2026: Caddy 2.11.7'],
    ['a dated section', '## 14 December 2026\n\nCaddy 2.11.7'],
    ['a history', `## Changelog\n\n${table('| Caddy | 2.11.7 |')}`],
    ['another thing between', 'Caddy with Valkey 2.11.7'],
    ['a list of things', 'Caddy, npm 2.11.7'],
    ['another name', 'caddy-exporter 2.11.7, my-caddy 2.11.7, caddy.js 2.11.7'],
    ['a least version', 'needs Caddy >= 2.11.7 or Caddy 2.11.5+'],
    ['a version of another kind', 'Caddy 2026.1.1, mailed as Caddy 2026-04b'],
    ['a far older one, rather of something else', 'Caddy 0.4.1'],
    ['a row with versions of two things', table('| Caddy | 2.11.7, Go 1.99.1, Node 24.1.0 |')],
    ['no version', 'Caddy listens on 192.0.2.10'],
  ])('silent for %s', (_what, content) => {
    stash('Proxy', content);
    expect(check()).toEqual([]);
  });

  it('silent for ended stashes, dated names and files of a history', () => {
    db.archiveStash(stash('Old', 'Caddy 2.11.7'), true);
    stash('Older [obsolete]', 'Caddy 2.11.7');
    stash('Report of 2026-12-14', 'Caddy 2.11.7');
    stash('Release notes', 'Caddy 2.11.7');
    stash('Proxy', 'Caddy 2.11.7', 'CHANGELOG.md');
    expect(check()).toEqual([]);
    stash('Proxy v2', 'Caddy 2.11.7');
    expect(check()).toHaveLength(1);
  });

  it('silent for things that are the name of a column or say nothing alone', () => {
    stash('Proxy', '| Caddy | Traefik |\n|--|--|\n| yes | no |\n\nCaddy 2.11.7. Version 2.11.7.');
    expect(check()).toEqual([]);
    expect(check('| Version | 2.11.9 |')).toEqual([]);
    expect(check('| Go | 2.11.9 |')).toEqual([]);
  });

  it('silent for a list of packages', () => {
    const packages = (count: number) => 'left-pad 1.3.0\n'.repeat(count) + 'Caddy 2.11.7';
    stash('List', packages(200), 'packages.txt');
    expect(check()).toEqual([]);
    stash('Proxy', packages(100), 'packages.txt');
    expect(check()).toHaveLength(1);
  });

  it('reads up to a million characters, the newest stashes first', () => {
    stash('Proxy', 'Caddy 2.11.7');
    const long = `Caddy listens.\n${'Nothing to see here.\n'.repeat(11_000)}`;
    for (let i = 0; i < 4; i++) stash(`Long ${i}`, long);
    expect(check()).toEqual(['Proxy: Caddy 2.11.7 (a.md:1)']);
    stash('Long 4', long);
    expect(check()).toEqual([]);
  });

  it('at most five stashes', () => {
    for (let i = 0; i < 7; i++) stash(`Proxy ${i}`, 'Caddy 2.11.7');
    expect(check()).toHaveLength(5);
  });

  it('only what the last write brought', () => {
    stash('Proxy', 'Caddy 2.11.7');
    const id = stash('Update', table('| Caddy | 2.11.9 |'));
    expect(db.knowledge.facts.check(id)).toHaveLength(1);
    db.updateStash(id, file(`More.\n\n${table('| Caddy | 2.11.9 |', '| Valkey | 8.1.3 |')}`));
    expect(db.knowledge.facts.check(id)).toEqual([]);
    expect(db.knowledge.facts.check('unknown')).toEqual([]);
  });

  it('a phrase of the search index stays a phrase', () => {
    stash('Proxy', 'NEAR("x") 2.11.7 and Open-WebUI 0.13.5');
    expect(check('| NEAR("x") OR | 2.11.9 |')).toEqual([]);
    expect(check('| Open WebUI | 0.14.3 |')).toEqual(['Proxy: Open WebUI 0.13.5 (a.md:1)']);
  });
});

describe('writtenVersions', () => {
  const written = (before: string[][], after: string[][]) =>
    writtenVersions(before, after).map(({ thing, version, kept }) => [thing, version, ...kept]);

  it.each<[string, string[][], string[][], string[][]]>([
    ['old and new', [], [['Caddy', '2.11.7 → 2.11.9']], [['Caddy', '2.11.9']]],
    ['now and before', [], [['Caddy', '2.11.9', '2.11.7']], [['Caddy', '2.11.9']]],
    ['another cell', [['Caddy', '2.11.9', 'a']], [['Caddy', '2.11.9', 'b']], []],
    [
      'now, beside what is available',
      [['Caddy', '2.11.7', '2.12.0']],
      [['Caddy', '2.11.9', '2.12.0']],
      [['Caddy', '2.11.9', '2.12.0']],
    ],
    [
      'available, beside what runs',
      [['Caddy', '2.11.7', '2.11.9']],
      [['Caddy', '2.11.7', '2.12.0']],
      [['Caddy', '2.12.0', '2.11.7']],
    ],
    [
      'two installations',
      [],
      [
        ['Caddy', '2.11.7'],
        ['Caddy (test)', '2.12.0'],
      ],
      [['Caddy (test)', '2.12.0', '2.11.7']],
    ],
    ['versions of several things', [], [['Docker', 'Engine 29.10.2, Compose 5.8.1']], []],
    ['a date first', [], [['2026-12-14', 'Caddy 2.11.9']], []],
  ])('%s', (_what, before, after, expected) => {
    expect(written(before, after)).toEqual(expected);
  });
});
