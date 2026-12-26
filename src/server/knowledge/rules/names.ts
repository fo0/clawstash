import { stripEndedMark } from '../ended';

/** Of white space only single spaces are left when this runs. */
const SEPARATOR = / [—–·|-] |: | [([]/;

/**
 * A name in two parts: what stands before its first separator, and the rest.
 * The mark for an ended stash belongs to neither.
 */
export function splitName(name: string): [head: string, rest: string] {
  const single = name.replace(/\s+/g, ' ').trim();
  const text = stripEndedMark(single).trim() || single;
  const match = SEPARATOR.exec(text);
  if (!match || match.index === 0) return [text, ''];
  const rest = text.slice(match.index + match[0].length);
  const opened = match[0].trim();
  return [
    text.slice(0, match.index).trim(),
    (opened === '(' || opened === '[' ? withoutCloser(rest, opened) : rest).trim(),
  ];
}

/** Removes the bracket that closes the one the name was cut at. */
function withoutCloser(rest: string, opened: '(' | '['): string {
  const closer = opened === '(' ? ')' : ']';
  let depth = 0;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === opened) depth++;
    else if (rest[i] === closer && depth-- === 0) return rest.slice(0, i) + rest.slice(i + 1);
  }
  return rest;
}

/** Names that are equal but for their date or version number. */
export interface Series {
  /** The name in lower case with a sign for each date. */
  key: string;
  /** Sorts within the series: `yyyymmdd`, parts the name leaves out are 0; or from a version number. */
  date: number;
}

/** English and German, long and short. Whole words only: "Marketing 2026" is no date. */
const MONTHS = [
  'jan(?:uary?)?|jän(?:ner)?',
  'feb(?:ruary?)?',
  'mar(?:ch)?|märz?|mrz',
  'apr(?:il)?',
  'may|mai',
  'jun[ei]?',
  'jul[yi]?',
  'aug(?:ust)?',
  'sept?(?:ember)?',
  'o[ck]t(?:ober)?',
  'nov(?:ember)?',
  'de[cz](?:ember)?',
];
const MONTH = `(${MONTHS.join('|')})\\.?`;
const MONTH_NAMES = MONTHS.map((names) => new RegExp(`^(?:${names})$`));
const YEAR = '((?:19|20)\\d\\d)';
const FROM = '(?<![\\p{L}\\p{N}]|\\d\\.)';
const TO = '(?![\\p{L}\\p{N}])';

/** Each reads its groups as year, month and day. */
const DATES: [pattern: RegExp, read: (groups: string[]) => (string | undefined)[]][] = [
  // 2026-12-23, 2026-12
  [
    new RegExp(`${FROM}${YEAR}-(\\d\\d)(?:-(\\d\\d)|(?!-\\d))${TO}`, 'gu'),
    ([y, m, d]) => [y, m, d],
  ],
  // 23.12.2026, 23.12.
  [new RegExp(`${FROM}(\\d{1,2})\\.(\\d{1,2})\\.${YEAR}?${TO}`, 'gu'), ([d, m, y]) => [y, m, d]],
  // 23.12.26, with two digits each, as "2.11.26" is rather a version
  [
    new RegExp(`${FROM}(\\d\\d)\\.(\\d\\d)\\.(\\d\\d)(?!\\.\\d)${TO}`, 'gu'),
    ([d, m, y]) => [`20${y}`, m, d],
  ],
  // 23 Dec 2026, 23. Dezember 2026, before the next one would take its month
  [new RegExp(`${FROM}(\\d{1,2})\\.? ${MONTH} ${YEAR}${TO}`, 'gu'), ([d, m, y]) => [y, m, d]],
  // Dec 23, 2026, December 2026
  [new RegExp(`${FROM}${MONTH} (?:(\\d{1,2}),? )?${YEAR}${TO}`, 'gu'), ([m, d, y]) => [y, m, d]],
];
const VERSION = /(?<![\p{L}\p{N}])v(\d{1,3})(?:\.(\d{1,3}))?(?:\.(\d{1,3}))?(?![\p{L}\p{N}]|\.\d)/u;

/** The series a name belongs to; `null` when it holds no date and no version (`v2`). */
export function seriesOf(name: string): Series | null {
  let key = stripEndedMark(name.normalize('NFC').toLowerCase().replace(/\s+/g, ' ')).trim();
  let first = Infinity;
  let date = 0;
  for (const [pattern, read] of DATES) {
    key = key.replace(pattern, (all: string, ...rest: unknown[]) => {
      // Behind the groups: where the match starts, and the whole text.
      const at = rest[rest.length - 2] as number;
      const value = dateNumber(read(rest.slice(0, -2) as string[]));
      if (value === null) return all;
      if (at < first) [first, date] = [at, value];
      return '#';
    });
  }
  if (first < Infinity) return { key, date };

  const version = VERSION.exec(key);
  if (!version) return null;
  const [major, minor, patch] = version.slice(1).map((part) => Number(part ?? 0));
  return {
    key: key.replace(version[0], 'v#'),
    date: major * 1_000_000 + minor * 1_000 + patch,
  };
}

/** `yyyymmdd`, or `null` when there is no such month or day. */
function dateNumber([y, m, d]: (string | undefined)[]): number | null {
  const month = MONTH_NAMES.findIndex((names) => names.test(m!)) + 1 || Number(m);
  const day = Number(d ?? 1);
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
  return Number(y ?? 0) * 10_000 + month * 100 + Number(d ?? 0);
}
