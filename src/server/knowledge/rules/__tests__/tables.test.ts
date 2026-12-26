import { describe, expect, it } from 'vitest';
import { CAPS } from '../caps';
import { factKey, factKeys, stashRows, tableRows, thingKeys } from '../tables';

const rowsOf = (content: string, filename = 'a.md', language = '') =>
  tableRows({ filename, language, content });
const cellsOf = (content: string) => rowsOf(content).map((row) => row.cells);
const HEAD = '| Service | Version |\n|---|---|\n';

describe('tableRows', () => {
  it('keeps the header, the section and the line of a row', () => {
    const content = `# Hosts\n\n## \`Proxy\` side ##\n\n${HEAD}| Caddy | 2.11.9 |\n`;
    expect(rowsOf(content, 'report.md')).toEqual([
      {
        file: 'report.md',
        line: 7,
        section: 'Proxy side',
        head: ['Service', 'Version'],
        cells: ['Caddy', '2.11.9'],
      },
    ]);
  });

  it.each([
    ['a link', '[Caddy](https://example.com/a_(b))', 'Caddy'],
    ['a picture in a link', '[![Caddy](logo.png)](https://example.com)', 'Caddy'],
    ['bold, code and strike', '**Caddy** `x` ~~old~~', 'Caddy x old'],
    ['a sign inside of code', '`*.example.com`', '*.example.com'],
    ['a line break', 'a<br>b<br/>c', 'a, b, c'],
    ['tags', '<b class="x">Caddy</b><sup>1</sup>', 'Caddy1'],
    ['an address in angle brackets', '<https://example.com>', 'https://example.com'],
    ['an escaped border', 'a \\| b', 'a | b'],
    ['a comparison', '1 < 2', '1 < 2'],
    ['an underscore', 'max_size', 'max_size'],
    ['broken markup', '[Caddy](https://example.com', '[Caddy](https://example.com'],
  ])('reads a cell with %s', (_what, cell, text) => {
    expect(cellsOf(`${HEAD}| ${cell} | 1 |`)).toEqual([[text, '1']]);
  });

  it.each([
    ['a code fence', `\`\`\`\n${HEAD}| a | 1 |\n\`\`\`\n`],
    ['a longer fence around a shorter one', `~~~~\n~~~\n${HEAD}| a | 1 |\n~~~~\n`],
    ['a fence that never closes', `\`\`\`md\n${HEAD}| a | 1 |\n`],
    ['a table without separator', '| a | 1 |\n| b | 2 |\n'],
    ['front matter', `---\ntitle: x\n${HEAD}| a | 1 |\n---\n`],
    ['rows with one filled cell', `${HEAD}| a | |\n| | 1 |\n| | |\n`],
    ['a lone separator', '|---|---|\n'],
  ])('finds nothing in %s', (_what, content) => {
    expect(cellsOf(content)).toEqual([]);
  });

  it('goes on behind a fence, and with Windows line ends', () => {
    const content = `\`\`\`\nx\n\`\`\`\n${HEAD}| a | 1 |\n`.replaceAll('\n', '\r\n');
    expect(rowsOf(content, 'a.markdown')).toMatchObject([{ line: 6, cells: ['a', '1'] }]);
  });

  it('ends a table at the first line without a border', () => {
    expect(cellsOf(`${HEAD}| a | 1 |\nend\n| b | 2 |\n`)).toEqual([['a', '1']]);
  });

  it('reads rows with fewer or more cells than the header', () => {
    expect(cellsOf(`${HEAD}| a | 1 | x |\n| b | 2\n`)).toEqual([
      ['a', '1', 'x'],
      ['b', '2'],
    ]);
  });

  it('reads Markdown only, by name or language', () => {
    expect(rowsOf(`${HEAD}| a | 1 |`, 'a.mdx')).toHaveLength(1);
    expect(rowsOf(`${HEAD}| a | 1 |`, 'notes', 'markdown')).toHaveLength(1);
    expect(rowsOf(`${HEAD}| a | 1 |`, 'a.txt')).toEqual([]);
  });

  it('keeps to the limits of a row and a file', () => {
    const wide = `${HEAD}|${'x|'.repeat(50)}\n| a | ${'😀'.repeat(300)} |\n`;
    const [row, long] = rowsOf(wide + '| b | 1 |\n'.repeat(1000));
    expect(row.cells).toHaveLength(CAPS.cellsPerRow);
    expect(long.cells[1]).toBe('😀'.repeat(150));
    expect(cellsOf(HEAD + '| b | 1 |\n'.repeat(1000))).toHaveLength(CAPS.rowsPerFile);
  });

  it('drops the row a large file is cut in', () => {
    const start = `${HEAD}| a | 1 |\n${'x'.repeat(CAPS.tableText - 60)}\n${HEAD}`;
    const content = `${start}| b | 2.11.9 |\n`;
    expect(content.length).toBeGreaterThan(CAPS.tableText);
    expect(cellsOf(content)).toEqual([['a', '1']]);
  });
});

describe('stashRows', () => {
  const file = (filename: string, rows: number) => ({
    filename,
    content: HEAD + '| a | 1 |\n'.repeat(rows),
  });

  it('leaves out attachments and keeps to the limit of a stash', () => {
    const files = [
      { ...file('a.md', 1), attachment: true },
      { ...file('b.md', 1), encoding: 'base64' },
      ...['c.md', 'd.md', 'e.md'].map((name) => file(name, 500)),
    ];
    const rows = stashRows(files);
    expect(rows).toHaveLength(CAPS.rowsPerStash);
    expect(new Set(rows.map((row) => row.file))).toEqual(new Set(['c.md', 'd.md', 'e.md']));
  });
});

describe('factKeys', () => {
  it.each([
    ['Reverse-Proxy', ['reverse proxy']],
    ['Caddy (reverse proxy)', ['caddy']],
    ['Keycloak, Valkey', ['keycloak, valkey', 'keycloak', 'valkey']],
    ['https://login.example.com/', ['login.example.com']],
    ['https://example.com/ (login)', ['example.com']],
    ['✅ Caddy', ['caddy']],
    ['SNAKE_CASE  name', ['snake case name']],
    ['42', []],
    ['3,5', []],
    ['x', []],
    ['y'.repeat(81), []],
    ['', []],
  ])('%j', (cell, keys) => {
    expect(factKeys(cell)).toEqual(keys);
  });

  it('makes one key of both forms of an accent', () => {
    expect(factKey('Café'.normalize('NFD'))).toBe(factKey('Café'.normalize('NFC')));
  });
});

describe('thingKeys', () => {
  it.each([
    ['192.0.2.10', ['192.0.2.10']],
    ['192.0.2.10:8080/health', ['192.0.2.10:8080/health']],
    ['login.example.com, valid for a year', ['login.example.com']],
    ['proxy:8080', ['proxy:8080']],
    ['/srv/caddy-data', ['/srv/caddy data']],
    ['node-02', ['node 02']],
    ['2.11.9', []],
    ['2026-12-23', []],
    ['12:30', []],
    ['runs well', []],
    ['open-source', []],
  ])('%j', (cell, keys) => {
    expect(thingKeys(cell)).toEqual(keys);
  });
});
