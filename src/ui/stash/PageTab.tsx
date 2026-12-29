import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { StashFile } from '../../types';
import { Content } from '../content/Content';
import type { OutlineItem } from '../content/outline';
import { useApp } from '../app/store';
import { Icon } from '../shared/icons';
import { FileHead } from './FileHead';
import { Foot } from './Foot';
import { InRow } from './frame';
import { Pager } from './Pager';
import { fitOf, partsOf, type Part } from './parts';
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

/** The headings of a file, and the text they were read from. */
interface Outline {
  of: string;
  items: OutlineItem[];
}

/**
 * One file of a stash, which scrolls, or all of them on pages of two columns,
 * turned sideways, where the reader wants that and it works. What goes where
 * on a page is decided in `pack.ts`, sizes are set in `layout.ts`.
 */
export function PageTab({ stash, route, wish, onFront }: Props) {
  const { width } = useApp();
  const phone = width === 'phone';
  const wrap = wrapLines.use() === 'true';
  const numbers = lineNumbers.use() === 'true';
  const chosen = pageView.use();
  const choice = phone ? 'auto' : chosen;
  const { files, id } = stash;
  const names = files.map((file) => file.filename).join('/');
  const version = [stash.version, stash.updated_at, names, wrap, numbers].join('|');

  const it = usePages({ route, files, choice, version, wish, onFront });
  const { view, pages, lack, shown, book, page, moved, open, turnTo } = it;
  const parts = useMemo(() => partsOf(shown), [shown]);
  const count = (pages && book?.pages) || 1;

  // A file tells its headings once it is mounted; until then it is listed by its name only.
  const [outlines, setOutlines] = useState<Record<string, Outline>>({});
  const onOutline = useCallback((file: StashFile, items: OutlineItem[]) => {
    setOutlines((old) => ({ ...old, [file.filename]: { of: file.content, items } }));
  }, []);
  const sections = useMemo(() => {
    const known = files.flatMap((file) => {
      const its = outlines[file.filename];
      return its && (shown.includes(file) || its.of === file.content)
        ? [[file.filename, its.items] as const]
        : [];
    });
    return sectionsOf(files, Object.fromEntries(known));
  }, [files, shown, outlines]);

  const { at, now } = useSpots(view, book, page, moved, sections);

  const [near, setNear] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    // A report or a very long file is only loaded when its page is the next one.
    const box = view.current;
    if (!box || !book || !pages) return;
    const on = [...box.querySelectorAll('[data-part]')].flatMap((el, i) => {
      const at = pageOf(box, book, el.getBoundingClientRect().left);
      return Math.abs(at - page) <= 1 ? [i] : [];
    });
    setNear((old) => (on.every((i) => old.has(i)) ? old : new Set([...old, ...on])));
  }, [view, book, pages, page]);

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
        {/* On the phone the menu above says the name, and "…" has all the rest. */}
        {files.length > 1 && !phone && <FileHead id={id} file={file} />}
        {(!pages || part.kind === 'flow' || near.has(i)) && (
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

  const contents = (count > 1 || !pages || parts.some((part) => part.kind === 'long')) && (
    <SectionMenu
      sections={sections}
      now={now}
      pageOf={(section: Section) => {
        const its = at[sections.indexOf(section)];
        return pages && count > 1 && Number.isFinite(its) ? its + 1 : undefined;
      }}
      onOpen={open}
    />
  );

  return (
    <div className="sp-page">
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- only listens to what
          happens in the text: wheel, finger, focus; every key is bound for the whole screen */}
      <div
        ref={it.ref}
        className="sp-view"
        data-fit={pages || !shown[0] ? undefined : fitOf(shown[0], choice)}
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
      {phone ? (
        <Foot id={id} front={fileOf(stash, { file: sections[now]?.file ?? route.file })}>
          {contents}
        </Foot>
      ) : (
        <InRow>
          {contents}
          {lack && <Lack>{lack}</Lack>}
          {pages && count > 1 && <Pager page={page} count={count} onTurn={leaf} />}
        </InRow>
      )}
    </div>
  );
}

/** Why there are no pages though the reader chose Split; an icon where the row is tight. */
function Lack({ children }: { children: string }) {
  const icon = useApp().width === 'narrow';
  return icon ? (
    <span className="sp-lack t-ib" role="img" aria-label={children} title={children}>
      <Icon name="info" />
    </span>
  ) : (
    <span className="sp-lack t-cut" title={children}>
      {children}
    </span>
  );
}

interface TextProps {
  file: StashFile;
  prefix: string;
  wrap: boolean;
  numbers: boolean;
  line: number;
  onOutline: (file: StashFile, items: OutlineItem[]) => void;
}

function FileText({ file, prefix, wrap, numbers, line, onOutline }: TextProps) {
  const last = useRef<OutlineItem[] | null>(null);
  const report = useCallback(
    (items: OutlineItem[]) => {
      last.current = items;
      onOutline(file, items);
    },
    [onOutline, file],
  );
  // The headings may stay the same in another text: they are told only when they change.
  useEffect(() => void (last.current && onOutline(file, last.current)), [onOutline, file]);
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
