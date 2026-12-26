/**
 * The stem of a word as FTS5's `porter` tokenizer has it (`fts5_tokenize.c` of
 * SQLite): the index of the server holds stems, so "updated" finds "updates".
 * Follows that code, also where it differs from the paper. The word comes in
 * lower case and without accents.
 */

const isVowel = (letter: string, afterConsonant: boolean) =>
  'aeiou'.includes(letter) || (afterConsonant && letter === 'y');

/** For each letter whether it is a consonant. */
function consonants(stem: string): boolean[] {
  const out: boolean[] = [];
  for (const letter of stem) out.push(!isVowel(letter, out.at(-1) ?? false));
  return out;
}

/** "m" of the algorithm: how often a vowel is followed by a consonant. */
const measure = (stem: string): number =>
  consonants(stem).filter((is, i, all) => i > 0 && is && !all[i - 1]).length;

const hasVowel = (stem: string) => consonants(stem).includes(false);

/** Ends with consonant, vowel, consonant, the last none of "wxy". */
function isShort(stem: string): boolean {
  if (/[wxy]$/.test(stem)) return false;
  const [a, b, c] = consonants(stem).slice(-3);
  return !!a && !b && !!c;
}

type Rules = readonly (readonly [end: string, put: string])[];

const STEP_2: Rules = [
  ['ational', 'ate'],
  ['tional', 'tion'],
  ['enci', 'ence'],
  ['anci', 'ance'],
  ['izer', 'ize'],
  ['logi', 'log'],
  ['bli', 'ble'],
  ['alli', 'al'],
  ['entli', 'ent'],
  ['ousli', 'ous'],
  ['eli', 'e'],
  ['ization', 'ize'],
  ['ation', 'ate'],
  ['ator', 'ate'],
  ['alism', 'al'],
  ['iveness', 'ive'],
  ['fulness', 'ful'],
  ['ousness', 'ous'],
  ['aliti', 'al'],
  ['iviti', 'ive'],
  ['biliti', 'ble'],
];
const STEP_3: Rules = [
  ['ical', 'ic'],
  ['ness', ''],
  ['icate', 'ic'],
  ['iciti', 'ic'],
  ['ful', ''],
  ['ative', ''],
  ['alize', 'al'],
];
const STEP_4: Rules = [
  ...['al', 'ance', 'ence', 'er', 'ic', 'able', 'ible', 'ant', 'ement', 'ment', 'ent', 'ion'],
  ...['ou', 'ism', 'ate', 'iti', 'ous', 'ive', 'ize'],
].map((end) => [end, '']);

/** The first ending that fits decides, whether its condition holds or not. */
function replace(word: string, rules: Rules, least: number): string {
  const rule = rules.find(([end]) => word.length > end.length && word.endsWith(end));
  if (!rule) return word;
  const stem = word.slice(0, -rule[0].length);
  if (measure(stem) < least || (rule[0] === 'ion' && !/[st]$/.test(stem))) return word;
  return stem + rule[1];
}

function withoutPlural(word: string): string {
  if (!word.endsWith('s') || word.endsWith('ss')) return word;
  return /(?:.ss|.i)es$/s.test(word) ? word.slice(0, -2) : word.slice(0, -1);
}

function withoutPast(word: string): string {
  if (word.length > 3 && word.endsWith('eed')) {
    return measure(word.slice(0, -3)) > 0 ? word.slice(0, -1) : word;
  }
  const end = word.length > 2 && word.endsWith('ed') ? 2 : 0;
  const cut = end || (word.length > 3 && word.endsWith('ing') ? 3 : 0);
  const stem = word.slice(0, word.length - cut);
  if (!cut || !hasVowel(stem)) return word;
  if (/.(?:at|bl|iz)$/s.test(stem) || /^(?:at|bl|iz)$/.test(stem)) return `${stem}e`;
  if (/([^aeioulsz])\1$/s.test(stem)) return stem.slice(0, -1);
  return measure(stem) === 1 && isShort(stem) ? `${stem}e` : stem;
}

const LEAST = 3;
const MOST = 64;

export function stemOf(word: string): string {
  // Counted in bytes; none of those of another letter is a vowel.
  const plain = /^[\0-\x7f]*$/.test(word);
  const bytes = plain ? word : String.fromCharCode(...encoder.encode(word.slice(0, MOST + 1)));
  if (bytes.length < LEAST || bytes.length > MOST) return word;
  let stem = withoutPast(withoutPlural(bytes));
  if (stem.endsWith('y') && hasVowel(stem.slice(0, -1))) stem = `${stem.slice(0, -1)}i`;
  stem = replace(replace(replace(stem, STEP_2, 1), STEP_3, 1), STEP_4, 2);
  if (stem.endsWith('e')) {
    const rest = stem.slice(0, -1);
    const m = measure(rest);
    if (m > 1 || (m === 1 && !isShort(rest))) stem = rest;
  }
  if (stem.endsWith('ll') && measure(stem.slice(0, -1)) > 1) stem = stem.slice(0, -1);
  if (plain) return stem;
  return decoder.decode(Uint8Array.from(stem, (letter) => letter.charCodeAt(0)));
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * What every word begins with whose stem begins with this one: stemming changes
 * letters only at the end ("happy" is `happi`, "sensibility" is `sensibl`).
 */
export const startOfStem = (stem: string): string =>
  stem.replace(/(?<=.)(?:(?<=b)le?|[ie])$/su, '');
