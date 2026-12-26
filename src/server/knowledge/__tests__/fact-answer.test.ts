import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClawStashDB } from '../../db';

/** Table rows as answers: which row speaks for a thing, and when none does. */
let db: ClawStashDB;
let day = 1;

const table = (head: string, ...rows: string[]) =>
  [head, head.replace(/[^|]+/g, '--'), ...rows].join('\n');
/** A stash with one file, written a day after the one before. */
const stash = (name: string, content: string, filename = 'a.md') => {
  vi.setSystemTime(new Date(Date.UTC(2026, 0, day++)));
  return db.createStash({ name, files: [{ filename, content }] }).id;
};
const answers = (query: string, max = 2) =>
  db.knowledge.facts.answer(query, max).map(({ cells }) => cells.join(' · '));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  day = 1;
  db = new ClawStashDB(':memory:');
  // Ties have no part in this.
  vi.spyOn(db.knowledge.ties, 'compute').mockImplementation(() => {});
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('answer', () => {
  it('gives the row with all that is needed to read it', () => {
    const id = stash(
      'Services — Hub',
      `# Services\n\n## Running\n\n${table('| Service | Host |', '| Keycloak | node-02 |')}`,
    );
    expect(db.knowledge.facts.answer('keycloak', 2)).toEqual([
      {
        id,
        name: 'Services — Hub',
        sign: 'Services',
        file: 'a.md',
        line: 7,
        section: 'Running',
        head: ['Service', 'Host'],
        cells: ['Keycloak', 'node-02'],
        updated: '2026-01-01T00:00:00.000Z',
        ended: false,
      },
    ]);
  });

  it('nothing for a query too long for the search, and at once', () => {
    stash('A', table('| Service | Version |', '| Caddy | 2.11.5 |'));
    const long = (count: number) => `Caddy${'!'.repeat(count)}`;
    expect(answers(long(1000))).toEqual(['Caddy · 2.11.5']);
    expect(db.searchStashes(long(1000)).total).toBe(1);
    const start = performance.now();
    for (const query of [long(3000), `${long(50_000)}x`, `Caddy ${'x '.repeat(1500)}`]) {
      expect(answers(query)).toEqual([]);
      expect(db.searchStashes(query).total).toBe(0);
    }
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('newest first, one row per stash, at most as many as asked for', () => {
    stash('A', table('| Service | Version |', '| Caddy | 2.11.5 |'));
    stash('B', table('| Service | Version |', '| Caddy | 2.11.7 |'));
    stash('C', table('| Service | Version |', '| Caddy | 2.11.9 |'));
    expect(answers('caddy')).toEqual(['Caddy · 2.11.9', 'Caddy · 2.11.7']);
    expect(answers('Caddy version', 9)).toEqual([
      'Caddy · 2.11.9',
      'Caddy · 2.11.7',
      'Caddy · 2.11.5',
    ]);
  });

  it('an ended stash comes last, however new', () => {
    const old = stash('A', table('| Service | Version |', '| Caddy | 2.11.5 |'));
    const replaced = stash('B', table('| Service | Version |', '| Caddy | 2.11.7 |'));
    stash('C [archived]', table('| Service | Version |', '| Caddy | 2.11.9 |'));
    expect(answers('caddy')).toEqual(['Caddy · 2.11.7', 'Caddy · 2.11.5']);
    db.setStashNotes(old, { links: [{ to: replaced, as: 'replaces' }] });
    expect(answers('caddy')).toEqual(['Caddy · 2.11.5', 'Caddy · 2.11.9']);
    expect(db.knowledge.facts.answer('caddy', 2)[1].ended).toBe(true);
  });

  it('every other word has to stand in the row, a filled column or the section', () => {
    stash(
      'Hosts',
      `## Production\n\n${table('| Host | Disk | Memory |', '| node-02 | 86 % | |', '| node-03 | 12 % | 8 GB |')}`,
    );
    expect(answers('node-02 disk')).toEqual(['node-02 · 86 % · ']);
    expect(answers('node-02 production')).toHaveLength(1);
    expect(answers('node-02 memory')).toEqual([]);
    expect(answers('node-02 price')).toEqual([]);
    expect(answers('how full is the disk of node-02')).toEqual([]);
  });

  it('a word stands for itself and for longer ones it begins, never for a part', () => {
    stash('A', table('| Service | Addresses | Portal |', '| Keycloak | login.example.com | x |'));
    expect(answers('keycloak address')).toHaveLength(1);
    expect(answers('keycloak port')).toEqual([]);
  });

  it('the longest run of words that names a thing counts', () => {
    stash('A', table('| Service | Host |', '| Uptime Kuma | node-01 |', '| Kuma | node-02 |'));
    expect(answers('uptime kuma')).toEqual(['Uptime Kuma · node-01']);
    expect(answers('host of uptime-kuma?')).toEqual(['Uptime Kuma · node-01']);
    expect(answers('kuma')).toEqual(['Kuma · node-02']);
  });

  it('"version" is met by a version number, whatever the column is called', () => {
    stash('A', table('| Dienst | Stand |', '| Caddy | 2.11.9 |', '| Valkey | gut |'));
    expect(answers('caddy version')).toHaveLength(1);
    expect(answers('Version Caddy')).toHaveLength(1);
    expect(answers('caddy versión')).toHaveLength(1);
    expect(answers('valkey version')).toEqual([]);
  });

  it('a row "Version" is no thing of that name', () => {
    stash('A', table('| What | Value |', '| Version | 2.11.9 |'));
    expect(answers('version')).toEqual([]);
    expect(answers('valkey version')).toEqual([]);
  });

  it('accents and umlauts make no difference to the words beside the thing', () => {
    stash('A', table('| Gerät | Größe | Prüfung |', '| Drucker | 40 cm | März |'));
    expect(answers('drucker große')).toHaveLength(1);
    expect(answers('DRUCKER PRUFUNG')).toHaveLength(1);
    expect(answers('drucker prüfung'.normalize('NFD'))).toHaveLength(1);
  });

  it('rows about a thing go before newer ones that only mention it', () => {
    stash('Hosts', table('| Host | Disk |', '| node-02 | 86 % |'));
    stash('Services', table('| Service | Host |', '| Keycloak | node-02 |'));
    expect(answers('node-02')).toEqual(['node-02 · 86 %', 'Keycloak · node-02']);
    expect(answers('node-02 service')).toEqual(['Keycloak · node-02']);
  });

  it.each([
    [
      'a history that grows downwards',
      ['| Caddy | 2.11.7 | |', '| Caddy | 2.11.9 | |'],
      'caddy',
      '2.11.9',
    ],
    [
      'a history that grows upwards',
      ['| Caddy | 2.11.9 | |', '| Caddy | 2.11.7 | |'],
      'caddy',
      '2.11.9',
    ],
    [
      'a second installation',
      ['| Caddy (test) | 2.12.0 | |', '| Caddy | 2.11.9 | |'],
      'caddy',
      '2.11.9',
    ],
    [
      'a second one asked for',
      ['| Caddy | 2.11.9 | |', '| Caddy (dev) | 2.12.0 | |'],
      'caddy dev',
      '2.12.0',
    ],
  ])('two rows for one thing in a table: %s', (_what, rows, query, version) => {
    stash('A', table('| Service | Version | Note |', ...rows));
    expect(db.knowledge.facts.answer(query, 2).map((row) => row.cells[1])).toEqual([version]);
  });

  it('no answer without a thing', () => {
    stash('A', table('| Service | Host |', '| Go | node-01 |', '| Caddy | node-01 |'));
    for (const query of ['', '  ', '?', 'c', '%', '"', '*', 'nothing', 'ca', '1.2']) {
      expect(answers(query), query).toEqual([]);
    }
    expect(answers('go')).toEqual(['Go · node-01']);
    expect(answers('caddy a b c d e f g')).toHaveLength(1);
    expect(answers('caddy a b c d e f g h')).toEqual([]);
  });

  it('an update replaces the rows, a delete takes them away', () => {
    const id = stash(
      'A',
      table('| Service | Version |', '| Caddy | 2.11.7 |', '| Valkey | 8.1.1 |'),
    );
    db.updateStash(id, {
      files: [
        { filename: 'a.md', content: table('| Service | Version |', '| Caddy | 2.11.9 |') },
        { filename: 'b.txt', content: table('| Service | Version |', '| Forgejo | 15.0.7 |') },
      ],
    });
    expect(answers('caddy')).toEqual(['Caddy · 2.11.9']);
    expect(answers('valkey')).toEqual([]);
    expect(answers('forgejo')).toEqual([]);
    db.deleteStash(id);
    expect(answers('caddy')).toEqual([]);
    expect(db.knowledge.db.prepare('SELECT COUNT(*) FROM stash_fact_keys').pluck().get()).toBe(0);
  });

  it('rows of an older version than the stored one do not answer', () => {
    const id = stash('A', table('| Service | Version |', '| Caddy | 2.11.7 |'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(db.knowledge.index, 'write').mockImplementation(() => {
      throw new Error('no index');
    });
    db.updateStash(id, {
      files: [{ filename: 'a.md', content: table('| Service | Version |', '| Caddy | 2.11.9 |') }],
    });
    expect(answers('caddy')).toEqual([]);
  });
});
