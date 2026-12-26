import { blankHtmlTags, isHtml } from '../stores/_search-lines';
import { isMarkdown, markdownLines, numberedLines } from './rules/markdown';
import { seriesOf } from './rules/names';
import { isLower, versionsIn } from './rules/versions';

/** A thing with the version just written for it. */
export interface NewVersion {
  /** `factKey` of the thing. */
  key: string;
  version: string;
  /**
   * Other versions the same stash still has for it: what runs beside what is
   * available, or a second installation. Who says one of them may be right.
   */
  kept: string[];
}

/** What a stash says about the version of a thing. */
export interface Statement {
  version: string;
  file: string;
  line: number;
}

/** A row about the thing, from `stash_facts`. */
export interface Fact {
  filename: string;
  line: number;
  section: string;
  cells: string[];
}

export interface TextFile {
  filename: string;
  language: string;
  content: string;
}

/** A line of a file that holds a version number. */
export interface VersionLine {
  file: string;
  line: number;
  /** With single spaces. */
  text: string;
  /** Text of the heading above. */
  section: string;
}

interface Place extends Statement {
  /** Every version in the row or line. */
  all: string[];
  /** Part of a history, so an old version is right there. */
  isPast: boolean;
}

/** A longer line is data, not a statement. */
const MAX_LINE = 1_000;
/** A file with more lines that hold a version is a list of packages. */
const MAX_VERSION_LINES = 200;
/** Characters between a thing and its version. */
const MAX_GAP = 28;
/** What stashes, files and sections are called that keep what was. */
const HISTORY = /change-?log|histor(?:y|ie)|verlauf|release.?notes/i;

/**
 * The newest version a stash gives a thing, when that is older than the new
 * one. `null` also when the stash has the new version anywhere: then the older
 * ones are its history.
 */
export function olderStatement(
  thing: NewVersion,
  stashName: string,
  facts: readonly Fact[],
  lines: readonly VersionLine[],
): Statement | null {
  if (isPast(stashName)) return null;
  let newest: Statement | null = null;
  for (const { all, isPast: past, ...statement } of placesOf(thing.key, facts, lines)) {
    const near = all.filter((version) => isNear(version, thing.version));
    if (near.some((version) => !isLower(version, thing.version))) return null;
    if (past || !near.includes(statement.version)) continue;
    if (!newest || isLower(newest.version, statement.version)) newest = statement;
  }
  return newest && !thing.kept.includes(newest.version) ? newest : null;
}

function* placesOf(
  key: string,
  facts: readonly Fact[],
  lines: readonly VersionLine[],
): Generator<Place> {
  const rows = new Set<string>();
  for (const { filename: file, line, section, cells } of facts) {
    rows.add(`${line} ${file}`);
    const all = versionsIn(cells.slice(1).join(' | '));
    yield { version: newestOfOne(all), file, line, all, isPast: isPast(file) || isPast(section) };
  }
  const mention = mentionOf(key);
  for (const { file, line, text, section } of lines) {
    if (rows.has(`${line} ${file}`)) continue;
    const version = versionBehind(text, mention);
    if (!version) continue;
    const past = isPast(file) || isPast(section) || startsWithDate(text);
    yield { version, file, line, all: versionsIn(text), isPast: past };
  }
}

/** Runs over a text once, so that each thing only looks at the few lines that matter. */
export function versionLines(file: TextFile): VersionLine[] {
  const found: VersionLine[] = [];
  if (!/\d[.-]\d/.test(file.content)) return found;
  for (const { number: line, text, section = '' } of linesOf(file)) {
    if (text.length > MAX_LINE || !versionsIn(text).length) continue;
    if (found.length === MAX_VERSION_LINES) return [];
    found.push({ file: file.filename, line, text: text.replace(/\s+/g, ' '), section });
  }
  return found;
}

function linesOf(file: TextFile): Iterable<{ number: number; text: string; section?: string }> {
  if (isMarkdown(file.filename)) return markdownLines(file.content);
  return numberedLines(isHtml(file) ? blankHtmlTags(file.content) : file.content);
}

function isPast(name = ''): boolean {
  return HISTORY.test(name) || isDated(name);
}

/** `seriesOf` puts "#" for a date and "v#" for a version ("Login v2"). */
function isDated(name: string): boolean {
  return /(?<!v)#/.test(seriesOf(name.replaceAll('#', ' '))?.key ?? '');
}

/** "- 2026-12-14: …", "| 14.12. | …", but not "Since 2026-12-14 …" */
function startsWithDate(line: string): boolean {
  const start = line.replace(/^[^\p{L}\p{N}]+/u, '').slice(0, 20);
  return seriesOf(start)?.key.startsWith('#') ?? false;
}

/** A thing as a word of its own: not in "my-proxy", "proxy-exporter" or "proxy.js". */
function mentionOf(key: string): RegExp {
  const name = key.match(/[\p{L}\p{N}]+/gu)!.join('[- ._]?');
  return new RegExp(
    String.raw`(?<![\p{L}\p{N}_.-])${name}(?![\p{L}\p{N}]|[-_./](?!v\d)\p{L})`,
    'giu',
  );
}

/** Between a thing and its version stand signs, "version" and at most one short word. */
const GAP =
  /^[^\p{L},;<>≥≤^~]*(?:\p{L}{1,3}[^\p{L},;<>≥≤^~]+)?(?:versi\p{L}*[^\p{L},;<>≥≤^~]+)?$/iu;
/** "1.2.3 → 1.2.4", "1.2.3 to 1.2.4" */
const STEP = /^[^\p{L}\p{N},;]{1,4}(?:\p{L}{2,3} )?$/u;

interface PlacedVersion {
  version: string;
  from: number;
  to: number;
}

/** The version a line gives the thing, of "1.2.3 → 1.2.4" the last one; `''` without any. */
function versionBehind(text: string, mention: RegExp): string {
  let versions: PlacedVersion[] | null = null;
  for (const match of text.matchAll(mention)) {
    versions ??= withPlaces(text);
    const end = match.index + match[0].length;
    let at = versions.findIndex(({ from }) => from >= end);
    if (at < 0) return '';
    const gap = text.slice(end, versions[at].from);
    // "1.2.0+" is a least version, as is "≥ 1.2.0".
    if (gap.length > MAX_GAP || !GAP.test(gap) || text[versions[at].to] === '+') continue;
    while (at + 1 < versions.length && isStep(text, versions[at], versions[at + 1])) at++;
    return versions[at].version;
  }
  return '';
}

function isStep(text: string, a: PlacedVersion, b: PlacedVersion): boolean {
  return STEP.test(text.slice(a.to, b.from)) && isNear(a.version, b.version);
}

function withPlaces(text: string): PlacedVersion[] {
  let to = 0;
  return versionsIn(text).map((version) => {
    const from = text.indexOf(version, to);
    to = from + version.length;
    return { version, from, to };
  });
}

/** `''` when the versions cannot all be of one thing: "Engine 29.10.2, Compose 5.8.1". */
export function newestOfOne(versions: readonly string[]): string {
  let newest = versions[0] ?? '';
  for (const version of versions) {
    if (!isNear(version, newest)) return '';
    if (isLower(newest, version)) newest = version;
  }
  return newest;
}

/** Whether two versions can be of the same thing: same shape, at most one major apart. */
function isNear(a: string, b: string): boolean {
  const [plainA, plainB] = [a, b].map((version) => version.replace(/^v/, ''));
  if (plainA === plainB) return true;
  const isComparable = isLower(a, b) || isLower(b, a);
  return isComparable && Math.abs(parseInt(plainA) - parseInt(plainB)) <= 1;
}
