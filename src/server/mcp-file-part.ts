import { quoteInput } from './mcp-format';
import { isMarkdown, markdownLines, headingText } from './knowledge/rules/markdown';

/** Headings named when the asked one is not there. */
const MAX_NAMED = 40;
const LINE_RANGE = /^(\d+)(?:\s*-\s*(\d+))?$/;
const HEADING_LEVEL = /^ {0,3}(#{1,6})/;

export interface FilePart {
  /** `24-41`: 1-based lines of the stored file, both included. */
  lines: string;
  total_lines: number;
  /** Lines of further headings with the same text. */
  also?: number[];
  content: string;
}

type PartRequest = { section?: string; lines?: string };

/**
 * The asked part of a text file, byte for byte as stored; `error` is written
 * for the caller. A section is a heading of a Markdown file with everything
 * below it, up to the next heading of the same or a higher level.
 */
export function readFilePart(
  file: { filename: string; language: string; content: string },
  { section, lines }: PartRequest,
): FilePart | { error: string } {
  if (section !== undefined && lines !== undefined) {
    return { error: "Use either 'section' or 'lines'." };
  }
  const stored = file.content.split('\n');
  const cutLines = (from: number, to: number): FilePart => ({
    lines: `${from}-${to}`,
    total_lines: stored.length,
    content: stored.slice(from - 1, to).join('\n'),
  });

  if (section === undefined) {
    const range = LINE_RANGE.exec(lines!.trim());
    const from = Number(range?.[1]);
    const to = Number(range?.[2] ?? from);
    if (!range || from < 1 || to < from) {
      return {
        error: `Invalid 'lines' value ${quoteInput(lines ?? '')}. Use a range such as "24-60".`,
      };
    }
    if (from > stored.length) {
      return { error: `"${file.filename}" has only ${stored.length} lines.` };
    }
    return cutLines(from, Math.min(to, stored.length));
  }

  if (!isMarkdown(file.filename) && file.language !== 'markdown') {
    return { error: `"${file.filename}" is not Markdown and has no sections. Use 'lines'.` };
  }
  const headings = [...markdownLines(file.content)]
    .filter(({ kind }) => kind === 'heading')
    .map((line) => ({ ...line, level: HEADING_LEVEL.exec(line.text)![1].length }));
  const wanted = plain(headingText(section));
  const found = headings.filter((heading) => plain(heading.section) === wanted);
  if (wanted === '' || found.length === 0) {
    const named = headings.slice(0, MAX_NAMED).map((heading) => JSON.stringify(heading.section));
    const more = headings.length > MAX_NAMED ? `, and ${headings.length - MAX_NAMED} more` : '';
    return {
      error:
        `Section ${quoteInput(section)} not found in "${file.filename}". ` +
        (named.length > 0 ? `Sections: ${named.join(', ')}${more}` : 'It has no headings.'),
    };
  }
  const [first, ...others] = found;
  const next = headings.find(({ number, level }) => number > first.number && level <= first.level);
  return {
    ...cutLines(first.number, next ? next.number - 1 : stored.length),
    ...(others.length > 0 && { also: others.map(({ number }) => number) }),
  };
}

/** A caller may leave out signs of markup or write a heading in another case. */
function plain(heading: string): string {
  return heading.replace(/\s+/g, ' ').trim().toLowerCase();
}
