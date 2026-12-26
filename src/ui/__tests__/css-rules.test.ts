import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { check, PREFIXES } from './css-check';

/**
 * Keeps the screens apart. They are built side by side and loaded one after the
 * other, so a rule that reaches beyond its own classes breaks another screen
 * only sometimes, depending on where the reader came from.
 */
const UI = fileURLToPath(new URL('..', import.meta.url));
const files = readdirSync(UI, { recursive: true, encoding: 'utf8' }).map((file) =>
  file.split(path.sep).join('/'),
);
const text = (file: string) => readFileSync(path.join(UI, file), 'utf8');
const sheets = files.filter((file) => file.endsWith('.css'));

describe('style sheets of src/ui', () => {
  it.each(sheets)('%s keeps to its own classes and to the tokens', (file) => {
    expect(check(file, text(file))).toEqual([]);
  });

  it('are all in use, and only by files beside them', () => {
    const imports = files
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
      .flatMap((file) =>
        [...text(file).matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+\.css)['"]/g)].map(
          ([, target]) => `${path.posix.dirname(file)}: ${target}`,
        ),
      );
    expect([...new Set(imports)].sort()).toEqual(
      sheets.map((file) => `${path.posix.dirname(file)}: ./${path.posix.basename(file)}`).sort(),
    );
  });

  // Forced colours give the text its own colour back, and the hidden shows again.
  it('hide nothing by a transparent colour', () => {
    // The field over the coloured text has to be read there as well.
    const hiding = sheets.filter((file) => /(?<![\w-])color:\s*transparent/.test(text(file)));
    expect(hiding).toEqual(['edit/text.css']);
  });

  it('have a prefix that belongs to one folder only', () => {
    const folders = new Map<string, Set<string>>();
    for (const [file, prefix] of Object.entries(PREFIXES)) {
      folders.set(prefix, (folders.get(prefix) ?? new Set()).add(path.posix.dirname(file)));
    }
    expect([...folders.values()].filter((it) => it.size > 1)).toEqual([]);
  });
});

/** The rules bite: one sample for each way out. */
describe('the check', () => {
  it.each([
    ['a class of another screen', '.sp-head { margin: 0 }'],
    ['a class without a prefix', '.card { margin: 0 }'],
    ['the same below an own class', '.mp-plane .card { margin: 0 }'],
    ['a class that only starts alike', '.mpx { margin: 0 }'],
    ['a shared class for everybody', '.t-btn { height: 20px }'],
    ['a shared class behind the comma', '.mp-bar .t-btn, .t-ib { height: 20px }'],
    ['a state word alone', '.on { margin: 0 }'],
    ['a state word as its own element', '.mp-sign .hot { margin: 0 }'],
    ['a state word alone within :is()', '.mp-sign > :is(.hot, .mp-dot) { margin: 0 }'],
    ['a state word alone within :has()', '.mp-sign:has(.hot) { margin: 0 }'],
    ['a foreign class within :not()', '.mp-sign:not(.card) { margin: 0 }'],
    ['a bare tag', 'button { margin: 0 }'],
    ['a bare tag in a media query', '@media (hover: none) { a { margin: 0 } }'],
    ['everything', '* { margin: 0 }'],
    ['the root', ':root { --t-ground: var(--t-raise) }'],
    ['an attribute alone', '[data-key] { margin: 0 }'],
    ['a nested foreign class', '.mp-sign { .card { margin: 0 } }'],
    ['a hex colour', '.mp-sign { color: #fff }'],
    ['a colour function', '.mp-sign { background: rgb(0 0 0 / 0.1) }'],
    ['a colour in a gradient', '.mp-sign { mask: linear-gradient(#000 80%, transparent) }'],
    ['a named colour', '.mp-sign { border: 1px solid White }'],
    ['a colour in a custom property', '.mp-sign { --mp-edge: oklch(0.7 0.1 200) }'],
    ['a colour in keyframes', '@keyframes mp-a { to { color: red } }'],
    ['foreign keyframes', '@keyframes pulse { to { opacity: 0 } }'],
    ['a container of the shell', '.mp-plane { container: app / inline-size }'],
    ['a container without a prefix', '.mp-plane { container-name: plane }'],
    ['a font', '@font-face { font-family: x }'],
    ['an import', "@import './other.css';"],
    ['a layer', '@layer base { .mp-sign { margin: 0 } }'],
  ])('finds %s', (_, css) => {
    expect(check('map/map.css', css)).not.toEqual([]);
  });

  it.each([
    '.mp-sign.hot:is(.lit, :hover) > .mp-name { color: var(--t-text) }',
    '.mp-bar .t-btn.on, .mp-bar > button { height: 28px }',
    '.mp-sign:not(.dim, :has(.mp-dot)) svg { color: currentColor; background: transparent }',
    '.mp-sign { &:hover { margin: 0 } &.hot { margin: 0 } .mp-name { margin: 0 } }',
    "@container app (width < 700px) { .mp-sign::after { content: 'white #fff }' } }",
    '.mp-plane { container: mp-plane / size; animation: mp-in 1s }',
    '@keyframes mp-in { from { opacity: 0 } }',
    '/* .card { color: red } */ .mp-a { background: color-mix(in srgb, var(--t-ink) 20%, transparent) }',
  ])('lets pass %s', (css) => {
    expect(check('map/map.css', css)).toEqual([]);
  });

  it('knows every file by name', () => {
    expect(check('map/more.css', '.mp-sign { margin: 0 }')).not.toEqual([]);
  });

  it('frees kept.css from the prefix, not from its own scope and not from the tokens', () => {
    expect(check('edit/kept.css', '.ed-code .token.string { color: var(--in-tk-str) }')).toEqual(
      [],
    );
    expect(check('edit/kept.css', '.token { margin: 0 }')).not.toEqual([]);
    expect(check('edit/kept.css', '.ed-code .token { color: red }')).not.toEqual([]);
  });
});
