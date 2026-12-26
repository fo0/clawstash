import { describe, expect, it } from 'vitest';
import { accessLogCsvFilename, csvCell } from '../access-log-csv';

describe('csvCell', () => {
  it('passes plain values through unquoted', () => {
    expect(csvCell('read')).toBe('read');
  });

  it('renders null and undefined as an empty cell', () => {
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(null)).toBe('');
  });

  it('quotes delimiters, quotes and line breaks and doubles inner quotes', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  it('neutralizes values a spreadsheet would run as a formula', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tcmd')).toBe("'\tcmd");
  });
});

describe('accessLogCsvFilename', () => {
  it('names the stash and the local date', () => {
    expect(accessLogCsvFilename('abc', new Date(2026, 9, 2, 23, 59))).toBe(
      'clawstash-access-log-abc-2026-10-02.csv',
    );
  });
});
