import type Database from 'better-sqlite3';
import type { CheckRow } from '../../knowledge-types';
import { endedSql } from './ended';
import {
  newestOfOne,
  olderStatement,
  versionLines,
  type Fact,
  type NewVersion,
  type TextFile,
  type VersionLine,
} from './fact-statements';
import { FTS_MATCHES } from './fts';
import { factKey } from './rules/tables';
import { isLower, versionsIn } from './rules/versions';

/** Things of one write that are looked up. */
const MAX_THINGS = 8;
/** Stashes read per thing, the last written ones. */
const MAX_STASHES = 20;
/** Characters read per file, and by one check over all stashes. */
const MAX_FILE_TEXT = 200_000;
const MAX_TEXT = 1_000_000;
const MAX_ANSWERS = 5;
const MAX_LABEL = 48;
/** Letters and digits; shorter names turn up in any text. */
const MIN_THING = 3;
/** A row "Version | 1.2.3" does not say of what. */
const NO_THING = /^(?:versi\p{L}*|release)$/u;

/** A thing with the version a write gave it. */
export interface WrittenVersion extends NewVersion {
  /** As written. */
  thing: string;
}

/** What a write says anew: versions the rows for the same thing had not before. */
export function writtenVersions(
  before: readonly string[][],
  after: readonly string[][],
): WrittenVersion[] {
  const old = versionsByThing(before);
  const written: WrittenVersion[] = [];
  for (const [key, rows] of versionsByThing(after)) {
    const known = new Set(old.get(key)?.flatMap((row) => row.versions));
    let best: { thing: string; version: string; fresh: string[] } | null = null;
    for (const { thing, versions } of rows) {
      const fresh = versions.filter((version) => !known.has(version));
      const version = newestOfOne(fresh);
      if (version && (!best || isLower(best.version, version))) best = { thing, version, fresh };
    }
    if (!best) continue;
    const { thing, version, fresh } = best;
    const all = rows.flatMap((row) => row.versions);
    written.push({ key, thing, version, kept: all.filter((other) => !fresh.includes(other)) });
  }
  return written;
}

function versionsByThing(rows: readonly string[][]) {
  const things = new Map<string, { thing: string; versions: string[] }[]>();
  for (const [thing, ...others] of rows) {
    const versions = versionsIn(others.join(' | '));
    const key = versions.length ? factKey(thing) : '';
    if (!isThing(key)) continue;
    things.set(key, [...(things.get(key) ?? []), { thing, versions }]);
  }
  return things;
}

/** Not a date or a number, long enough and not just a word for "version". */
function isThing(key: string): boolean {
  const signs = key.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  return signs >= MIN_THING && /^\p{L}/u.test(key) && !NO_THING.test(key);
}

/**
 * Other stashes that still give one of these things an older version. Silent
 * where the text leaves a doubt: a wrong hint costs more than a missing one.
 */
export function olderStatements(
  db: Database.Database,
  id: string,
  written: readonly WrittenVersion[],
): CheckRow[] {
  const isColumn = db
    .prepare("SELECT 1 FROM stash_terms WHERE kind = 'c' AND term = ? LIMIT 1")
    .pluck();
  const things = written.filter(({ key }) => !isColumn.get(key)).slice(0, MAX_THINGS);
  const texts = new Texts(db);
  const found = new Map<string, CheckRow>();
  for (const thing of things) {
    const others = mentions(db, id, thing.key);
    const facts = factsOf(db, thing.key, [...others.keys()]);
    for (const [other, name] of others) {
      const statement = olderStatement(thing, name, facts.get(other) ?? [], texts.of(other));
      if (!statement) continue;
      const says = `${thing.thing.slice(0, MAX_LABEL)} ${statement.version}`;
      const row = found.get(other);
      if (row) row.says += `, ${says}`;
      else if (found.size < MAX_ANSWERS) {
        found.set(other, { id: other, name, says, file: statement.file, line: statement.line });
      }
    }
  }
  return [...found.values()];
}

/**
 * The stashes whose files name a thing, ID to name, without ended ones. Every
 * write gives a stash a new row in the search index, so its order is that of the
 * writes and spares sorting all matches.
 */
function mentions(db: Database.Database, id: string, key: string): Map<string, string> {
  const phrase = key.match(/[\p{L}\p{N}]+/gu)!.join(' ');
  const rows = db
    .prepare(
      `SELECT s.id, s.name FROM ${FTS_MATCHES} CROSS JOIN stashes s ON s.id = c.c0
       WHERE stashes_fts MATCH ? AND s.id <> ? AND NOT ${endedSql('s')}
       ORDER BY f.rowid DESC LIMIT ${MAX_STASHES}`,
    )
    .all(`file_content : "${phrase}"`, id) as { id: string; name: string }[];
  return new Map(rows.map((row) => [row.id, row.name]));
}

function factsOf(db: Database.Database, key: string, ids: string[]): Map<string, Fact[]> {
  const rows = db
    .prepare(
      `SELECT f.stash_id, f.filename, f.line, f.section, f.cells
       FROM stash_fact_keys k JOIN stash_facts f ON f.id = k.fact_id
         JOIN stashes s ON s.id = f.stash_id
         JOIN stash_index i ON i.stash_id = s.id AND i.version = s.version
       WHERE k.key = ? AND k.first = 1 AND f.stash_id IN (SELECT value FROM json_each(?))
       ORDER BY f.id`,
    )
    .all(key, JSON.stringify(ids)) as (Omit<Fact, 'cells'> & { stash_id: string; cells: string })[];
  const facts = new Map<string, Fact[]>();
  for (const { stash_id: id, ...row } of rows) {
    facts.set(id, [...(facts.get(id) ?? []), { ...row, cells: JSON.parse(row.cells) }]);
  }
  return facts;
}

/** The stashes one check reads, each once and all of them up to a limit. */
class Texts {
  private readonly lines = new Map<string, VersionLine[]>();
  private left = MAX_TEXT;

  constructor(private readonly db: Database.Database) {}

  of(id: string): VersionLine[] {
    const known = this.lines.get(id);
    if (known) return known;
    const lines: VersionLine[] = [];
    const files = this.db
      .prepare(
        `SELECT filename, language, substr(content, 1, ${MAX_FILE_TEXT}) AS content FROM stash_files
         WHERE stash_id = ? AND encoding <> 'base64' AND attachment = 0 ORDER BY sort_order`,
      )
      .iterate(id) as Iterable<TextFile>;
    for (const file of files) {
      if (this.left <= 0) break;
      this.left -= file.content.length;
      lines.push(...versionLines(file));
    }
    this.lines.set(id, lines);
    return lines;
  }
}
