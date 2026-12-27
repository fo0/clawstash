import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Content } from '../content/Content';
import type { OutlineItem } from '../content/outline';
import { useApp } from '../app/store';
import { FileHead } from './FileHead';
import { Foot } from './Foot';
import { partsOf, type Part } from './parts';
import { SectionMenu, sectionsOf, type Section } from './SectionMenu';
import { pageOf, rollOf } from './spots';
import { usePages } from './usePages';
import { fileOf, lineNumbers, pageView, wrapLines, type TabProps } from './useStash';
import { useSpots } from './useSpots';
import { useTurning } from './useTurning';

interface Props extends TabProps {
  /** Counts the clicks on a file above the page: also the one shown opens at its start. */
  wish: number;
  /** Told of the file at the top of the page and of all that show on it. */
  onFront: (file: string, shown: readonly string[]) => void;
}

/**
 * The files of a stash as one column that scrolls, or as pages of columns,
 * turned sideways, where the reader wants them and they work. What goes where
 * is decided in `pack.ts`, sizes are set in `layout.ts`.
 */
export function PageTab({ stash, route, wish, onFront }: Props) {
  const { width } = useApp();
  const phone = width === 'phone';
  const wrap = wrapLines.use() === 'true';
  const numbers = lineNumbers.use() === 'true';
  const choice = pageView.use();
  const { files, id } = stash;
  const parts = useMemo(() => partsOf(files), [files]);
  const names = files.map((file) => file.filename).join('/');
  const version = [stash.version, stash.updated_at, names, wrap, numbers].join('|');

  const it = usePages({ route, phone, choice, version, wish, onFront });
  const { view, book, page, moved, asked, open, turnTo } = it;
  const pages = book?.mode !== 'roll';
  const count = book?.pages ?? 1;

  const [outlines, setOutlines] = useState<Record<string, OutlineItem[]>>({});
  const onOutline = useCallback((file: string, outline: OutlineItem[]) => {
    setOutlines((old) => ({ ...old, [file]: outline }));
  }, []);
  const sections = useMemo(() => sectionsOf(files, outlines), [files, outlines]);

  const { at, now } = useSpots(view, book, page, moved, sections, asked);

  const [near, setNear] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    // A report or a very long file is only loaded when its page is the next one.
    const box = view.current;
    if (!box || !book) return;
    const on = [...box.querySelectorAll('[data-part]')].flatMap((el, i) => {
      const at = pageOf(box, book, el.getBoundingClientRect().left);
      return Math.abs(at - page) <= 1 || book.mode === 'roll' ? [i] : [];
    });
    setNear((old) => (on.every((i) => old.has(i)) ? old : new Set([...old, ...on])));
  }, [view, book, page]);

  const { leaf, on: turning } = useTurning({
    pages,
    turn: (by) => turnTo(page + by),
    toEnd: (last) => turnTo(last ? count - 1 : 0),
    roll: () => {
      const box = view.current;
      if (!box) return null;
      if (!pages) return box;
      const rolls = [...box.querySelectorAll<HTMLElement>('[data-part]')].filter(rollOf);
      const on = (el: HTMLElement) => pageOf(box, book!, el.getBoundingClientRect().left) === page;
      return rolls.find(on) ?? null;
    },
  });

  const onClick = (event: MouseEvent) => {
    // A link to a heading of the page: the browser would only scroll, and write an entry.
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link) return;
    event.preventDefault();
    const id = link.getAttribute('href')!.slice(1);
    const targets = [...view.current!.querySelectorAll<HTMLElement>('[id]')];
    const target = targets.find((el) => el.id === id || encodeURIComponent(el.id) === id);
    const file = target?.closest<HTMLElement>('[data-file]')?.dataset.file;
    const line = target?.closest<HTMLElement>('[data-line]')?.dataset.line;
    if (file) open({ file, line: Number(line ?? 0) });
  };

  const draw = (part: Part, i: number) =>
    part.files.map((file) => (
      <div key={file.filename} className="sp-file" data-file={file.filename}>
        {files.length > 1 && <FileHead id={id} file={file} />}
        {(part.kind === 'flow' || near.has(i)) && (
          <FileText
            file={file}
            prefix={files.length > 1 ? `f${files.indexOf(file)}-` : ''}
            wrap={wrap}
            numbers={numbers}
            line={file.filename === (route.file || files[0].filename) ? route.line : 0}
            onOutline={onOutline}
          />
        )}
      </div>
    ));

  return (
    <div className="sp-page">
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- only listens to what
          happens in the text: wheel, finger, focus; every key is bound for the whole screen */}
      <div
        ref={it.ref}
        className="sp-view"
        data-view={choice}
        data-scroll={pages ? undefined : 'page'}
        tabIndex={-1}
        onScrollCapture={(event) => it.onScroll(event.target)}
        onFocus={(event) => it.onFocus(event.target)}
        onPointerDown={it.onMove}
        onKeyDown={it.onMove}
        onClick={onClick}
        {...turning}
        onWheel={(event) => {
          it.onMove();
          turning.onWheel(event);
        }}
      >
        <div className="sp-strip">
          {parts.map((part, i) => (
            <section
              key={part.files[0].filename}
              data-part={part.kind}
              aria-label={part.kind === 'flow' ? undefined : part.files[0].filename}
              tabIndex={part.kind === 'flow' ? undefined : -1}
            >
              {draw(part, i)}
            </section>
          ))}
        </div>
      </div>
      <Foot
        pages={pages && count > 1 ? { page, count, onTurn: leaf } : null}
        phone={phone}
        id={id}
        front={fileOf(stash, { file: sections[now]?.file ?? route.file })}
      >
        {(count > 1 || !pages || parts.some((part) => part.kind === 'long')) && (
          <SectionMenu
            sections={sections}
            now={now}
            phone={phone}
            pageOf={(section: Section) => {
              const its = at[sections.indexOf(section)];
              return pages && count > 1 && Number.isFinite(its) ? its + 1 : undefined;
            }}
            onOpen={open}
          />
        )}
      </Foot>
    </div>
  );
}

interface TextProps {
  file: TabProps['stash']['files'][number];
  prefix: string;
  wrap: boolean;
  numbers: boolean;
  line: number;
  onOutline: (file: string, outline: OutlineItem[]) => void;
}

function FileText({ file, prefix, wrap, numbers, line, onOutline }: TextProps) {
  const { filename } = file;
  const report = useCallback(
    (outline: OutlineItem[]) => onOutline(filename, outline),
    [onOutline, filename],
  );
  return (
    <Content
      file={file}
      mode="page"
      wrap={wrap}
      numbers={numbers}
      marks={line > 0 ? { lines: [{ from: line, to: line }] } : undefined}
      onOutline={report}
      idPrefix={prefix}
    />
  );
}
