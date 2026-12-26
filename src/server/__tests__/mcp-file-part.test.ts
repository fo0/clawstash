import { describe, it, expect } from 'vitest';
import { ClawStashDB } from '../db';
import { readFilePart, type FilePart } from '../mcp-file-part';
import { tableRows } from '../knowledge/rules/tables';

const TEXT = [
  '# Proxy', // 1
  'Intro',
  '## Hosts', // 3
  '| a | b |',
  '### `node-1`', // 5
  'Web',
  '```sh',
  '# Hosts', // 8, a comment in code
  '```',
  '## Limits ##', // 10
  '64 MB\r',
  '## Hosts', // 12
  'again',
].join('\n');

const file = (content = TEXT, filename = 'proxy.md', language = 'markdown') => ({
  ...{ content, filename, language },
});
const part = (request: { section?: string; lines?: string }, of = file()) =>
  readFilePart(of, request) as FilePart;
const error = (request: { section?: string; lines?: string }, of = file()) =>
  (readFilePart(of, request) as { error: string }).error;

describe('readFilePart by section', () => {
  it('gives the heading and all below it, up to the next one of its level', () => {
    expect(part({ section: 'Hosts' })).toEqual({
      lines: '3-9',
      total_lines: 13,
      also: [12],
      content: TEXT.split('\n').slice(2, 9).join('\n'),
    });
    expect(part({ section: 'Proxy' }).lines).toBe('1-13');
  });

  it('takes a heading in any case, with or without its markup', () => {
    for (const section of ['node-1', '`node-1`', '### NODE-1']) {
      expect(part({ section }).lines).toBe('5-9');
    }
  });

  it('keeps every byte', () => {
    expect(part({ section: 'Limits' })).toEqual({
      lines: '10-11',
      total_lines: 13,
      content: '## Limits ##\n64 MB\r',
    });
  });

  it('names the sections there are when none fits', () => {
    expect(error({ section: 'Ports' })).toBe(
      'Section "Ports" not found in "proxy.md". Sections: "Proxy", "Hosts", "node-1", "Limits", "Hosts"',
    );
    expect(error({ section: 'x' }, file('no heading'))).toMatch(/It has no headings\.$/);
    expect(error({ section: 'x' }, file('# x', 'x.sh', 'bash'))).toMatch(/is not Markdown/);
    const many = Array.from({ length: 45 }, (_, i) => `# h${i}`).join('\n');
    expect(error({ section: 'x' }, file(many))).toMatch(/"h39", and 5 more$/);
  });
});

describe('a section named by a search', () => {
  const TABLE = '| Thing | Port |\n|---|---|\n| needle | 80 |\n';
  const HEADINGS = [
    'With `code`, **bold** and a [link](https://example.com/a)',
    '`*.example.com`',
    '#5 fix',
    'C# #',
    '![](x.png)',
    'Cut ' + 'word '.repeat(80),
    'Cut ' + '🤖'.repeat(200),
    'Cut in a [link](https://example.com/' + 'x'.repeat(400) + ')',
  ];
  const named = (of: ReturnType<typeof file>) => {
    const db = new ClawStashDB(':memory:');
    db.createStash({ name: 'x', files: [of] });
    const { heading } = db.searchStashes('needle').stashes[0].places![0];
    db.close();
    return heading!;
  };

  it.each(HEADINGS)('is found: %s', (heading) => {
    const of = file(`# Top\n\n## ${heading}\n\n${TABLE}\n## Next\n`);
    const shown = tableRows(of)[0].section;
    for (const section of [named(of), heading, ...(shown ? [shown, `## ${heading}`] : [])]) {
      expect(part({ section }, of).lines, section).toBe('3-8');
    }
  });

  it.each([
    ['x.mdx', ''],
    ['x', 'markdown'],
    ['x', 'md'],
  ])('is found in %s with language "%s"', (filename, language) => {
    const of = file(`## Hosts\n${TABLE}`, filename, language);
    expect(part({ section: named(of) }, of).lines).toBe('1-5');
  });

  it('is found below front matter with a comment and a fence', () => {
    const of = file(`---\n# note\nrun: |\n  \`\`\`\n---\n## Hosts\n${TABLE}`);
    expect(part({ section: named(of) }, of).lines).toBe('6-10');
  });
});

describe('readFilePart by lines', () => {
  it('gives a range or one line, of any text file', () => {
    expect(part({ lines: '10-11' }).content).toBe('## Limits ##\n64 MB\r');
    expect(part({ lines: '2' }, file('a\nb\nc', 'x.sh', 'bash'))).toEqual({
      ...{ lines: '2-2', total_lines: 3, content: 'b' },
    });
  });

  it('ends at the end of the file', () => {
    expect(part({ lines: '12 - 900' })).toMatchObject({ lines: '12-13' });
    expect(error({ lines: '14-20' })).toBe('"proxy.md" has only 13 lines.');
  });

  it('refuses what is no range', () => {
    for (const lines of ['0-3', '5-2', 'all', '', '-4']) {
      expect(error({ lines }), lines).toMatch(/^Invalid 'lines' value/);
    }
    expect(error({ lines: '1-2', section: 'Hosts' })).toMatch(/either/);
  });
});
