import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { AttachmentView } from './AttachmentView';
import { CodeView } from './CodeView';
import { HtmlView } from './HtmlView';
import { kindOf, languageOf, PAGE_LIMIT, type ContentFile } from './kind';
import { MarkdownView } from './MarkdownView';
import type { Marks } from './marks';
import { MermaidView } from './MermaidView';
import type { OutlineItem } from './outline';
import './content.css';
import './tables.css';
import './kept.css';

export type { ContentFile } from './kind';
export type { LineRange, Marks } from './marks';
export { lineElement, type OutlineItem } from './outline';

export interface ContentProps {
  file: ContentFile;
  /** `page`: Markdown, HTML, SVG and Mermaid drawn, anything else as code. `source`: the stored text. */
  mode: 'page' | 'source';
  /** Break long lines of code instead of scrolling sideways. */
  wrap: boolean;
  /** Line numbers beside code. Not in code blocks of a Markdown page. */
  numbers: boolean;
  /** Compared by value, so an object written in place is fine. */
  marks?: Marks;
  /** Headings of a Markdown page, again whenever they change; `[]` for everything else. */
  onOutline?: (outline: OutlineItem[]) => void;
  /** Put before heading ids. Needed only when several Markdown files stand on one screen. */
  idPrefix?: string;
}

/** Shows one stored file in the type of the app. Brings no frame, padding or scrolling of its own. */
export function Content({ file, mode, wrap, numbers, marks, onOutline, idPrefix }: ContentProps) {
  const language = useMemo(() => languageOf(file), [file]);
  const kind = kindOf(file, language);
  const empty = mode === 'page' ? !file.content.trim() : !file.content;
  const tooLong = kind === 'markdown' && file.content.length > PAGE_LIMIT;
  const page = mode === 'page' && !tooLong && !empty;

  const marksKey = JSON.stringify(marks ?? {});
  const ownMarks = useMemo(() => JSON.parse(marksKey) as Marks, [marksKey]);

  // The latest callback without an effect run for each new one. A layout
  // effect: it is in place before any view reports its headings.
  const listener = useRef(onOutline);
  useLayoutEffect(() => {
    listener.current = onOutline;
  });
  const report = useCallback((outline: OutlineItem[]) => listener.current?.(outline), []);
  const hasOutline = page && kind === 'markdown';
  useEffect(() => {
    if (!hasOutline) report([]);
  }, [hasOutline, report]);

  const source = (why?: string) => (
    <>
      {why && <p className="in-none">{why}, shown as source</p>}
      <CodeView text={file.content} language={language} numbers={numbers} marks={ownMarks} />
    </>
  );
  const view = () => {
    if (kind === 'attachment') return <AttachmentView file={file} />;
    if (empty) return <p className="in-none">Empty file</p>;
    if (page && kind === 'markdown') {
      return (
        <MarkdownView
          text={file.content}
          idPrefix={idPrefix}
          marks={ownMarks}
          onOutline={report}
          otherwise={source('Nested too deep for a page')}
        />
      );
    }
    if (page && kind === 'html') {
      return <HtmlView name={file.filename} text={file.content} words={ownMarks.words} />;
    }
    if (page && kind === 'mermaid') return <MermaidView file={file} />;
    return source(mode === 'page' && tooLong ? 'Too long for a page' : undefined);
  };
  return <div className={`in${wrap ? ' in-wrap' : ''}`}>{view()}</div>;
}
