import { memo, useDeferredValue, useMemo, type Ref } from 'react';
import { LINE_LIMIT, highlightLines } from '../content/pieces';
import type { Piece } from '../diff/blocks';

/** Changed lines, from 0, with the words that differ; null when the whole line is new. */
export type LineMarks = ReadonlyMap<number, readonly Piece[] | null>;

interface LineProps {
  text: string;
  html: string | null;
  changed: boolean;
  words: readonly Piece[] | null;
}
const Line = memo(function Line({ text, html, changed, words }: LineProps) {
  const inside = () => {
    if (words) {
      return words.map((it, i) => (
        <span key={i} className={it.on ? 'ed-word' : undefined}>
          {it.text}
        </span>
      ));
    }
    // From Prism, which escapes the text.
    return html === null ? text : <span dangerouslySetInnerHTML={{ __html: html }} />;
  };
  return <div className={changed ? 'ed-line new' : 'ed-line'}>{inside()}</div>;
});

/** The coloured copy under the field. What was just typed stands there at once, its colour follows. */
export function Paint({ lines, text, language, marks }: PaintProps) {
  const later = useDeferredValue(text);
  const painted = useMemo(() => {
    const old = later.split('\n');
    const longest = old.reduce((most, line) => Math.max(most, line.length), 0);
    return {
      lines: old,
      html: longest > LINE_LIMIT ? null : highlightLines(later, language, longest),
    };
  }, [later, language]);

  const { lines: old, html } = painted;
  let head = 0;
  while (head < lines.length && lines[head] === old[head]) head++;
  const shift = old.length - lines.length;
  let tail = lines.length;
  while (tail > head && tail + shift > head && lines[tail - 1] === old[tail - 1 + shift]) tail--;
  const htmlOf = (i: number) =>
    (i < head ? html?.[i] : i >= tail ? html?.[i + shift] : null) ?? null;

  return (
    <div className="in ed-paint" aria-hidden="true">
      {lines.map((line, i) => (
        <Line
          key={i}
          text={line}
          html={htmlOf(i)}
          changed={marks.has(i)}
          words={wordsFor(marks.get(i), line)}
        />
      ))}
    </div>
  );
}
interface PaintProps {
  lines: readonly string[];
  text: string;
  language: string;
  marks: LineMarks;
}
/** The marks come a moment after the text: words of another text are not drawn. */
const wordsFor = (words: readonly Piece[] | null | undefined, line: string) =>
  words?.map((it) => it.text).join('') === line ? (words ?? null) : null;

interface GutterProps {
  /** From 0; the last one is not drawn. */
  first: number;
  last: number;
  marks: LineMarks;
  numbers: boolean;
  ref: Ref<HTMLDivElement>;
}

/** Numbers and changed lines of a long text that does not wrap: only those in view. */
export function Gutter({ first, last, marks, numbers, ref }: GutterProps) {
  const lines = Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i);
  const at = (line: number) => ({ top: `calc(${line} * 1lh)` });
  return (
    <div ref={ref} className="ed-gutter" aria-hidden="true">
      <div className="ed-bands">
        {lines.map(
          (line) => marks.has(line) && <i key={line} className="ed-band" style={at(line)} />,
        )}
      </div>
      {numbers && (
        <div className="ed-nos">
          {lines.map((line) => (
            <span key={line} className={marks.has(line) ? 'ed-no new' : 'ed-no'} style={at(line)}>
              {line + 1}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
