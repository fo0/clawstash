import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import MarkdownBody from '../../components/MarkdownBody';
import { hydrateMermaidPlaceholders } from '../../utils/mermaid-hydrate';
import { useDiagramTheme } from './ink';
import { tryPage } from './markdown';
import type { Marks } from './marks';
import type { OutlineItem } from './outline';

interface Props {
  text: string;
  idPrefix?: string;
  /** Must keep its identity while its content is the same: it decides whether the page is built anew. */
  marks: Marks;
  onOutline: (outline: OutlineItem[]) => void;
  /** Shown for a text that cannot be made a page. */
  otherwise: ReactNode;
}

/**
 * A Markdown file as a page. The HTML is one string that `MarkdownBody`
 * writes once (its memo keeps drawn diagrams alive, #286): lines, marks and
 * table classes are part of that string, never added to the mounted page.
 */
export function MarkdownView({ text, idPrefix, marks, onOutline, otherwise }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const themeOf = useDiagramTheme(ref);
  const page = useMemo(() => tryPage(text, { idPrefix, marks }), [text, idPrefix, marks]);

  // After every render on purpose: the call skips diagrams that are drawn or
  // on their way in the colours of the theme, and a pass bound to `page` alone would miss a page that
  // was written again for another reason.
  useEffect(() => {
    if (ref.current && themeOf) hydrateMermaidPlaceholders(ref.current, themeOf);
  });

  // By value: marks change with every letter of a search, the headings do not.
  const outline = JSON.stringify(page?.outline ?? []);
  useEffect(() => onOutline(JSON.parse(outline) as OutlineItem[]), [outline, onOutline]);

  if (!page) return otherwise;
  return (
    <div className="in-md" ref={ref}>
      <MarkdownBody html={page.html} />
    </div>
  );
}
