import { describe, expect, it } from 'vitest';
import type { StashContext, Tie } from '../../../knowledge-types';
import type { StashFile } from '../../../types';
import { inOrder } from '../Band';
import { splitName, successorOf } from '../name';
import { fitOf, FLOW_CHARS, FLOW_LINES, partsOf } from '../parts';
import { sectionsOf } from '../SectionMenu';

const file = (filename: string, content = 'text', more: Partial<StashFile> = {}): StashFile => ({
  id: filename,
  stash_id: 's1',
  filename,
  content,
  language: '',
  sort_order: 0,
  attachment: false,
  encoding: 'utf8' as const,
  updated_at: '',
  ...more,
});
const kinds = (files: StashFile[]) =>
  partsOf(files).map(({ kind, files }) => `${kind} ${files.map((it) => it.filename).join(',')}`);

describe('fitOf', () => {
  it.each([
    ['a.md', 'wide', 'text', 'whole'],
    ['a.html', 'edge', 'sheet', 'edge'],
    ['a.svg', 'edge', 'sheet', 'edge'],
    ['a.mmd', 'whole', 'sheet', 'whole'],
    ['a.yml', 'whole', 'text', 'whole'],
  ])('%s is %s with Auto, %s with Single, %s with Full', (name, auto, single, full) => {
    const fits = (['auto', 'single', 'full'] as const).map((view) => fitOf(file(name), view));
    expect(fits).toEqual([auto, single, full]);
  });

  it('keeps the margins of the pages with Split, or the window would turn between low and high', () => {
    expect(fitOf(file('a.html'), 'split')).not.toBe('edge');
  });
});

describe('partsOf', () => {
  it('lets texts flow together and gives a report and a drawing their own sheet', () => {
    const files = ['a.md', 'b.yml', 'c.html', 'd.mmd', 'e.sh'].map((name) => file(name));
    expect(kinds(files)).toEqual(['flow a.md,b.yml', 'html c.html', 'draw d.mmd', 'flow e.sh']);
  });

  it('has no sheet for an empty report', () => {
    expect(kinds([file('a.html', '\n'), file('b.md')])).toEqual(['flow a.html,b.md']);
  });

  it('lets a file scroll that is too long, alone or with the others', () => {
    const long = 'x'.repeat(FLOW_CHARS + 1);
    const many = 'x\n'.repeat(FLOW_LINES * 0.7);
    expect(kinds([file('a.log', long), file('b.md')])).toEqual(['long a.log', 'flow b.md']);
    expect(kinds([file('a.md', many), file('b.md', many)])).toEqual(['flow a.md', 'long b.md']);
  });

  it('does not count what is only named', () => {
    const picture = file('a.png', 'A'.repeat(FLOW_CHARS * 2), {
      encoding: 'base64',
      attachment: true,
    });
    expect(kinds([picture, file('b.md')])).toEqual(['flow a.png,b.md']);
  });
});

describe('sectionsOf', () => {
  const head = (text: string, level: number, line: number) => ({
    text,
    level,
    line,
    id: text.toLowerCase(),
  });

  it('puts the headings under their file, and leaves out its title', () => {
    const sections = sectionsOf([file('a.md'), file('b.yml')], {
      'a.md': [head('Title', 1, 1), head('First', 2, 3), head('Deep', 3, 5), head('Low', 4, 7)],
    });
    expect(sections.map(({ text, level, line }) => [text, level, line])).toEqual([
      ['a.md', 0, 0],
      ['First', 1, 3],
      ['Deep', 2, 5],
      ['b.yml', 0, 0],
    ]);
  });

  it('calls the only file by its title, or its start "Top"', () => {
    const texts = (heads: ReturnType<typeof head>[]) =>
      sectionsOf([file('a.md')], { 'a.md': heads }).map(({ text }) => text);
    expect(texts([head('Title', 1, 1), head('First', 2, 3)])).toEqual(['Title', 'First']);
    expect(texts([head('One', 2, 1), head('Two', 2, 3)])).toEqual(['Top', 'One', 'Two']);
    expect(texts([])).toEqual(['Top']);
  });
});

const tie = (id: string, more: Partial<Tie> = {}): Tie => ({
  id,
  name: id,
  sign: '',
  why: 'both on caddy',
  weight: 0.5,
  by: 'text',
  ended: false,
  state: '',
  updated: '2026-12-01T00:00:00.000Z',
  changed: false,
  ...more,
});
const around = (related: Tie[], belongs = ''): StashContext => ({
  ready: true,
  related,
  total: related.length,
  belongs: belongs ? { id: belongs, sign: belongs, why: 'named there' } : null,
  changed: null,
});

describe('inOrder', () => {
  it('starts with what it hangs on and ends with what has ended', () => {
    const ties = [tie('a', { ended: true }), tie('b'), tie('c'), tie('d')];
    expect(inOrder(around(ties, 'c')).map(({ id }) => id)).toEqual(['c', 'b', 'd', 'a']);
  });
});

describe('successorOf', () => {
  it('believes an agent only', () => {
    const said = tie('b', { by: 'agent', why: 'replaced by' });
    expect(successorOf(around([tie('a', { why: 'replaced by' }), said]))?.id).toBe('b');
    expect(successorOf(around([tie('a')]))).toBeUndefined();
    expect(successorOf(null)).toBeUndefined();
  });
});

describe('splitName', () => {
  it.each([
    ['caddy — reverse proxy', 'caddy', 'reverse proxy'],
    ['Keycloak: login for all', 'Keycloak', 'login for all'],
    ['Notes (2026)', 'Notes', '(2026)'],
    ['re-start', 're-start', ''],
    ['A: b', 'A: b', ''],
    ['caddy - ', 'caddy - ', ''],
    ['', '', ''],
  ])('%s', (name, lead, rest) => expect(splitName(name)).toEqual({ lead, rest }));
});
