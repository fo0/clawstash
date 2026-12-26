import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GROUND } from '../app/boot';
import { read } from './css-check';

const css = readFileSync(new URL('../app/theme.css', import.meta.url), 'utf8');
const [layer] = read(css);
const tokensOf = (body: string) =>
  Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()]),
  );
const block = (head: string, from = layer!.inner) =>
  tokensOf(from.find((it) => it.head === head)?.body ?? '');

const dark = block(':root');
const light = { ...dark, ...block(':root.t-light') };
const media = layer!.inner.find((it) => it.head.includes('prefers-color-scheme'))!;

/** Relative luminance, WCAG 2.2. */
function luminance(theme: Record<string, string>, token: string): number {
  let value = theme[token] ?? '';
  while (value.startsWith('var(')) value = theme[value.slice(4, -1)] ?? '';
  const hex = value.length === 4 ? value.replace(/[0-9a-f]/gi, '$&$&') : value;
  const parts = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);
  const [r, g, b] = parts.map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(theme: Record<string, string>, ink: string, ground: string): number {
  const [a, b] = [luminance(theme, ink), luminance(theme, ground)].sort((x, y) => y - x);
  return (a! + 0.05) / (b! + 0.05);
}

/** Every pair of text and ground that the controls and the screens use. */
const PAIRS: [string, string[]][] = [
  ['--t-text', ['--t-ground', '--t-raise', '--t-raise2', '--t-raise3', '--in-focus']],
  ['--t-muted', ['--t-ground', '--t-raise', '--t-raise2']],
  ['--t-faint', ['--t-ground', '--t-raise', '--t-raise2']],
  ['--t-on-ink', ['--t-ink', '--t-ink2', '--t-ink3']],
  ['--t-on-ink2', ['--t-ink']],
  ['--t-add', ['--t-ground', '--t-raise', '--t-add-bg']],
  ['--t-del', ['--t-ground', '--t-raise', '--t-del-bg']],
  ['--t-text', ['--t-add-bg', '--t-del-bg']],
  ['--t-on-word', ['--t-add-word', '--t-del-word']],
  ['--in-ins-fg', ['--in-ins']],
];

describe('theme.css', () => {
  it('has the same light block for "light" and for "system"', () => {
    expect(block(':root.t-sys', media.inner)).toEqual(block(':root.t-light'));
  });

  it('starts on the ground that boot.ts paints before it is there', () => {
    expect([dark['--t-ground'], light['--t-ground']]).toEqual([GROUND.dark, GROUND.light]);
  });

  it.each([
    ['dark', dark],
    ['light', light],
  ])('is readable in %s (4.5 to 1)', (_, theme) => {
    const weak = PAIRS.flatMap(([ink, grounds]) =>
      grounds
        .map((ground) => ({ ink, ground, ratio: contrast(theme, ink, ground) }))
        .filter(({ ratio }) => !(ratio >= 4.5)),
    );
    expect(weak).toEqual([]);
  });
});
