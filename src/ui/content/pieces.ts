import { highlightCode } from '../../languages';
import { splitHighlightedLines } from '../../utils/code-lines';
import { escapeHtml } from '../../utils/html';
import { count } from '../shared/count';
import { HIGHLIGHT_LIMIT } from './kind';
import { lineClass, markLine, type LineRange } from './marks';

/**
 * Source is drawn in pieces of lines, so a file of 10 MB costs as much as the
 * part on screen. Three limits keep one piece small: lines, characters, and
 * the length of a single line (a minified file is one line of megabytes).
 */
const PIECE_LINES = 400;
/** From here on pieces are ten times as long: millions of short lines would leave too many. */
const MANY_PIECES = 1_000;
const PIECE_CHARS = 100_000;
export const LINE_LIMIT = 20_000;

export interface Piece {
  /** Number of its first line, from 1. */
  first: number;
  /** How many lines it holds. */
  count: number;
  /** Where its text starts and ends in the file, without the last line break. */
  from: number;
  to: number;
}

/** Cut a text into pieces. A line break at the very end opens no further line. */
export function cutPieces(text: string): { pieces: Piece[]; lines: number; longest: number } {
  const pieces: Piece[] = [];
  let line = 1;
  let longest = 0;
  let piece: Piece = { first: 1, count: 0, from: 0, to: 0 };
  let at = 0;
  for (;;) {
    const next = text.indexOf('\n', at);
    const end = next < 0 ? text.length : next;
    longest = Math.max(longest, end - at);
    piece.count++;
    piece.to = end;
    line++;
    if (next < 0 || next === text.length - 1) break;
    at = next + 1;
    const most = pieces.length < MANY_PIECES ? PIECE_LINES : PIECE_LINES * 10;
    if (piece.count >= most || at - piece.from >= PIECE_CHARS) {
      pieces.push(piece);
      piece = { first: line, count: 0, from: at, to: at };
    }
  }
  pieces.push(piece);
  return { pieces, lines: line - 1, longest };
}

/** Highlighted lines of the whole file, or null when it is too long for that. */
export function highlightLines(text: string, language: string, longest: number): string[] | null {
  if (text.length > HIGHLIGHT_LIMIT || longest > LINE_LIMIT) return null;
  return splitHighlightedLines(highlightCode(text, language));
}

interface PieceLook {
  numbers: boolean;
  pattern?: RegExp;
  ranges: readonly LineRange[];
}

/** HTML of one piece: a row per line, its number first when wanted. */
export function pieceHtml(
  text: string,
  piece: Piece,
  highlighted: readonly string[] | null,
  { numbers, pattern, ranges }: PieceLook,
): string {
  const lines = text.slice(piece.from, piece.to).split('\n');
  return lines
    .map((full, i) => {
      const n = piece.first + i;
      const line = full.length > LINE_LIMIT ? full.slice(0, LINE_LIMIT) : full;
      let html = highlighted?.[n - 1] ?? escapeHtml(line);
      if (pattern) html = markLine(html, line, pattern);
      if (line !== full) {
        const rest = count(full.length - LINE_LIMIT);
        html += `<span class="in-more"> … ${rest} more characters</span>`;
      }
      const name = lineClass(ranges, n);
      const number = numbers ? `<span class="in-n">${n}</span>` : '';
      return `<div class="in-l${name && ` ${name}`}" data-line="${n}">${number}<span class="in-t">${html}\n</span></div>`;
    })
    .join('');
}
