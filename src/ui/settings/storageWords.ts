import type { ImportResult, Stats } from '../../types';
import type { Rank } from './Ranks';
import { some } from '../shared/count';

/** What the storage answers mean, without a browser. */

// As in `languages.ts`, which would bring the whole highlighter along.
const NAMES: Record<string, string> = {
  markup: 'HTML',
  html: 'HTML',
  xml: 'XML',
  svg: 'SVG',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  jsx: 'JSX',
  tsx: 'TSX',
  json: 'JSON',
  yaml: 'YAML',
  css: 'CSS',
  sql: 'SQL',
  csharp: 'C#',
  cpp: 'C++',
  php: 'PHP',
  toml: 'TOML',
  ini: 'INI',
};
const nameOf = (language: string) =>
  NAMES[language] ?? language.charAt(0).toUpperCase() + language.slice(1);

/**
 * The most used languages and the others as one: the server names ten at most
 * and leaves out files without a language, so "Others" is the rest of all files.
 */
export function languages(stats: Pick<Stats, 'topLanguages' | 'totalFiles'>, most = 10): Rank[] {
  const shown = stats.topLanguages.slice(0, most);
  const rest = stats.totalFiles - shown.reduce((sum, { count }) => sum + count, 0);
  return [
    ...shown.map(({ language, count }) => ({
      key: language,
      name: nameOf(language),
      value: count,
    })),
    ...(rest > 0 ? [{ key: '', name: 'Others', value: rest }] : []),
  ];
}

/** "caddy [archived]" as "caddy": the list is of these anyway. */
export const bareName = (name: string) => name.replace(/\s*[[(][^\])]*[\])]\s*$/, '') || name;

/** What an import brought and what it could not keep, in lines. */
export function importedLines({ imported }: ImportResult): { done: string; left: string } {
  const { stashes, files, versions, links, places, skipped } = imported;
  const list = [
    some(stashes, 'stash', 'stashes'),
    some(files, 'file'),
    some(versions, 'version'),
    ...(links === undefined ? [] : [some(links, 'link')]),
    ...(places === undefined ? [] : [some(places, 'place on the map', 'places on the map')]),
  ];
  const left = [
    skipped?.links ? some(skipped.links, 'link') : '',
    skipped?.places ? some(skipped.places, 'place') : '',
  ].filter(Boolean);
  return {
    done: list.join(', '),
    left: left.length ? `Left out because they fit no stash in the file: ${left.join(', ')}` : '',
  };
}
