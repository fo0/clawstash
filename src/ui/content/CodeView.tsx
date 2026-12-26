import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { patternsOf } from '../shared/words';
import type { LineRange, Marks } from './marks';
import { cutPieces, highlightLines, pieceHtml, type Piece } from './pieces';

interface Props {
  text: string;
  language: string;
  numbers: boolean;
  /** Must keep its identity while its content is the same. */
  marks: Marks;
}

/** Up to this many pieces are drawn at once, so the browser's own search finds everything. */
const EAGER_PIECES = 5;
const NO_LINES: readonly LineRange[] = [];

const Rows = memo(function Rows({
  text,
  piece,
  highlighted,
  numbers,
  pattern,
  ranges,
}: {
  text: string;
  piece: Piece;
  highlighted: readonly string[] | null;
  numbers: boolean;
  pattern?: RegExp;
  ranges: readonly LineRange[];
}) {
  const html = pieceHtml(text, piece, highlighted, { numbers, pattern, ranges });
  return <div className="in-piece" dangerouslySetInnerHTML={{ __html: html }} />;
});

/** Source text: rows with numbers, highlighting and marks, drawn where the reader is. */
export function CodeView({ text, language, numbers, marks }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const { pieces, lines, longest } = useMemo(() => cutPieces(text), [text]);
  const highlighted = useMemo(
    () => highlightLines(text, language, longest),
    [text, language, longest],
  );
  const pattern = useMemo(
    () => patternsOf(marks.words ?? '').find((p) => text.search(p) >= 0),
    [text, marks],
  );
  const ranges = marks.lines ?? NO_LINES;

  const [seen, setSeen] = useState({ pieces, on: new Set<number>() });
  const all = pieces.length <= EAGER_PIECES;

  // Drawn from the start: the top, every marked line, and the first word found.
  const wanted = useMemo(() => {
    const on = new Set([0]);
    const hit = pattern ? text.search(pattern) : -1;
    pieces.forEach((p, i) => {
      const last = p.first + p.count - 1;
      if (ranges.some((r) => r.from <= last && r.to >= p.first)) on.add(i);
      if (hit >= p.from && hit <= p.to) on.add(i);
    });
    return on;
  }, [pieces, ranges, pattern, text]);

  useEffect(() => {
    if (all || !ref.current || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver(
      (entries) => {
        // With its neighbours, so scrolling meets finished rows.
        const near = entries
          .filter((e) => e.isIntersecting)
          .flatMap((e) =>
            [-1, 0, 1].map((d) => Number((e.target as HTMLElement).dataset.piece) + d),
          );
        if (near.length === 0) return;
        setSeen((old) => {
          const on = old.pieces === pieces ? old.on : new Set<number>();
          return near.every((i) => on.has(i)) ? old : { pieces, on: new Set([...on, ...near]) };
        });
      },
      { rootMargin: '600px' },
    );
    for (const el of ref.current.children) watch.observe(el);
    return () => watch.disconnect();
  }, [all, pieces]);

  const isOn = (i: number) => all || wanted.has(i) || (seen.pieces === pieces && seen.on.has(i));
  return (
    <div
      className="in-lines"
      ref={ref}
      style={{ '--in-digits': String(lines).length } as CSSProperties}
    >
      {pieces.map((piece, i) => (
        <div key={piece.first} data-piece={i}>
          {isOn(i) ? (
            <Rows {...{ text, piece, highlighted, numbers, pattern, ranges }} />
          ) : (
            // As high as its rows, so the scroll bar tells the truth.
            <div
              data-line={piece.first}
              data-end={piece.first + piece.count - 1}
              style={{ height: `${piece.count}lh` }}
            />
          )}
        </div>
      ))}
    </div>
  );
}
