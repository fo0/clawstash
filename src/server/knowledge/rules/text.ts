import { blankHtmlTags, isHtml } from '../../stores/_search-lines';
import { CAPS, RULES, isReadable, type RuleFile } from './caps';
import { seriesOf, splitName, type Series } from './names';

export { CAPS, RULES };

/** What the index keeps of one stash, read from the stash alone. */
export interface Digest {
  /** Head of the name (`splitName`), normalized like `text`. */
  head: string;
  series: Series | null;
  /**
   * Different words of the name, lower case, that may be its subject: those of
   * the head, and of the rest those the text says too. What stands there alone
   * is a label ("Hub", "Backlog"), and no word of the stash.
   */
  nameWords: string[];
  /** Different tags, lower case. */
  tags: string[];
  /** Words with their count, most frequent first. A word of the name counts three more. */
  terms: [word: string, count: number][];
  /** IP addresses, then hosts, then absolute paths. */
  addresses: string[];
  /** Description and text in lower case, with single spaces and without quotes and markup signs. */
  text: string;
}

export interface DigestInput {
  name: string;
  description: string;
  tags: readonly string[];
  files: readonly RuleFile[];
}

const WORD = /\p{L}[\p{L}\p{M}\p{N}]{2,24}/gu;
const NAME_WEIGHT = 3;

export function digest(stash: DigestInput): Digest {
  const name = stash.name.normalize('NFC');
  const description = stash.description.normalize('NFC');
  const text = stashText(stash.files).normalize('NFC');
  const [head, rest] = splitName(name);
  const said = countWords(`${description}\n${text}`);
  const nameWords = [...words(head), ...words(rest).filter((word) => said.has(word))];
  return {
    head: normalize(head),
    series: seriesOf(name),
    nameWords: [...new Set(nameWords)],
    tags: [...new Set(stash.tags.map((tag) => tag.normalize('NFC').toLowerCase()))],
    terms: mostFrequent(countWords(nameWords.join(' '), NAME_WEIGHT), said),
    addresses: addressesIn(text),
    text: normalize(`${description}\n${text}`),
  };
}

/** Text of a file for words: HTML comes without script, style and tags. */
export function plainText(file: RuleFile): string {
  if (!isHtml({ filename: file.filename, language: file.language ?? '' })) {
    return file.content.slice(0, CAPS.wordsPerFile);
  }
  return blankHtmlTags(file.content.slice(0, CAPS.htmlPerFile))
    .replace(/&#?[a-z0-9]{1,31};/gi, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, CAPS.wordsPerFile);
}

function stashText(files: readonly RuleFile[]): string {
  let text = '';
  let read = 0;
  for (const file of files) {
    if (!isReadable(file)) continue;
    if (text.length >= CAPS.wordsPerStash || read >= CAPS.readPerStash) break;
    read += Math.min(file.content.length, CAPS.htmlPerFile);
    text += `\n\n${plainText(file)}`;
  }
  return text.slice(0, CAPS.wordsPerStash);
}

function words(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[„“”‘’"'`*_]/g, '')
    .replace(/\s+/g, ' ');
}

function countWords(text: string, weight = 1): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of words(text)) counts.set(word, (counts.get(word) ?? 0) + weight);
  return counts;
}

function mostFrequent(name: Map<string, number>, text: Map<string, number>): [string, number][] {
  const counts = new Map(name);
  for (const [word, count] of text) counts.set(word, (counts.get(word) ?? 0) + count);
  // Stable: words with the same count stay in the order of the text.
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, CAPS.terms);
}

const IP = /(?<![\p{L}\p{N}_.])\d{1,3}(?:\.\d{1,3}){3}(?![\p{L}\p{N}_]|\.\d)(?::\d{1,5}(?!\d))?/gu;
/** Whole runs, taken apart afterwards: a pattern for hosts would read hostile text again and again. */
const NAME_RUN = /[\p{L}\p{N}_.-]+/gu;
const HOST_LABEL = /^[\p{L}\p{N}-]+$/u;
const TOP_LABEL = /^\p{L}{2,12}$/u;
const MAX_HOST_LENGTH = 253;
const PATH = /(?<![\p{L}\p{N}_.])\/(?:srv|opt|etc|var|mnt|home|usr)\/[\p{L}\p{N}_./-]+/gu;

function addressesIn(text: string): string[] {
  const found = new Set<string>();
  const add = (address: string) => {
    if (found.size < CAPS.addresses) found.add(address);
  };
  for (const [ip] of text.matchAll(IP)) add(ip);
  for (const [run] of text.matchAll(NAME_RUN)) {
    if (found.size >= CAPS.addresses) break;
    const host = hostIn(run);
    if (host) add(host);
  }
  for (const [path] of text.matchAll(PATH)) {
    if (found.size >= CAPS.addresses) break;
    add(path.replace(/[./]+$/, ''));
  }
  return [...found];
}

/** The host a run of name characters starts with, `''` when it is none. */
function hostIn(run: string): string {
  // `Math.max` and a missing space after a full stop look like hosts, but for the capital.
  if (run.length > MAX_HOST_LENGTH || !run.includes('.') || run !== run.toLowerCase()) return '';
  const labels = run.replace(/^[.-]+|[.-]+$/g, '').split('.');
  while (labels.length > 1 && !TOP_LABEL.test(labels.at(-1)!)) labels.pop();
  return labels.length > 1 && labels.every((label) => HOST_LABEL.test(label))
    ? labels.join('.')
    : '';
}
