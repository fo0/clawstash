import { useDeferredValue, useEffect, useLayoutEffect, useRef } from 'react';
import { Content } from '../content/Content';
import { lineElement } from '../content/outline';
import type { FileDiff } from './diffs';
import type { Row } from './form';
import type { Heading } from './names';
import { SectionList } from './Sections';
import { lineNumbers, wrapText } from './settings';

/** A line to go to; a new object goes there again. */
export interface Goal {
  row: number;
  line: number;
  /** Stay when the line is in view: the caret moves within what one sees. */
  gently?: boolean;
}

interface Props {
  row: Row;
  /** Marks the changed lines. */
  diff: FileDiff | undefined;
  goal: Goal | null;
}

const ABOVE = 12;

function goTo(box: HTMLElement, { line, gently }: Goal): void {
  const target = line > 1 && lineElement(box, line);
  if (!target) {
    if (!gently) box.scrollTop = 0;
    return;
  }
  const at = target.getBoundingClientRect();
  const frame = box.getBoundingClientRect();
  if (gently && at.top >= frame.top && at.top < frame.bottom - 40) return;
  box.scrollTop += at.top - frame.top - (gently ? frame.height / 3 : ABOVE);
}

/** The finished page of what is typed, a moment behind the typing. */
export function PageView({
  row,
  diff,
  goal,
  onTop,
}: Props & { onTop?: (box: HTMLElement) => void }) {
  const file = useDeferredValue(row);
  const wrap = wrapText.use() === 'true';
  const numbers = lineNumbers.use() === 'true';
  const box = useRef<HTMLDivElement>(null);
  const lines = diff?.old
    ? diff.blocks
        .filter((it) => it.plus > 0)
        .map((it) => ({ from: it.to + 1, to: it.to + it.plus, tone: 'new' as const }))
    : [];
  useLayoutEffect(() => {
    if (goal && box.current) goTo(box.current, goal);
  }, [goal]);
  const latest = useRef(onTop);
  useEffect(() => {
    latest.current = onTop;
  });
  useEffect(() => {
    if (box.current) latest.current?.(box.current);
  }, [file]);
  return (
    <div
      className="ed-page t-scroll"
      ref={box}
      role="region"
      aria-label="Page"
      tabIndex={-1}
      onScroll={onTop && ((event) => onTop(event.currentTarget))}
    >
      <Content file={file} mode="page" wrap={wrap} numbers={numbers} marks={{ lines }} />
    </div>
  );
}

interface TabProps extends Props {
  headings: readonly Heading[];
  wide: boolean;
  /** First line in view. */
  top: number;
  onTop: (line: number) => void;
  onJump: (line: number) => void;
}

/** The same as a tab of its own, with the headings beside it. */
export function PageTab({ headings, wide, top, onTop, onJump, ...page }: TabProps) {
  const look = (box: HTMLElement) => {
    const edge = box.getBoundingClientRect().top + 2 * ABOVE;
    const above = headings.filter((it) => {
      const element = lineElement(box, it.line);
      return element && element.getBoundingClientRect().top <= edge;
    });
    onTop(above.at(-1)?.line ?? 1);
  };
  return (
    <div className="ed-one">
      <PageView {...page} onTop={look} />
      {wide && <SectionList headings={headings} top={top} onJump={onJump} />}
    </div>
  );
}
