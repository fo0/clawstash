import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { copy } from '../shared/copy';
import { Lines, PlusMinus } from '../diff/Lines';
import { Icon } from '../shared/icons';
import { hasPatch, patchOf, rowsOf, startOf, type Comparison, type FileChange } from './comparison';
import type { PagePart } from './inPage';
import { InPage, type Pages } from './useChangePages';

/** Lines drawn at once for one file and for all; the rest comes on request. */
const PER_FILE = 500;
const AT_FIRST = 1500;
/** `Lines` ends there. */
const MOST = 1900;
const LONG_VALUE = 3000;

const cut = (text: string) => (text.length > LONG_VALUE ? `${text.slice(0, LONG_VALUE)} …` : text);
/** Old and new value fit side by side. */
const isShort = (text: string) => text.length <= 80 && !text.includes('\n');
const many = (n: number) => n.toLocaleString('en-US');

export const copyPatch = (files: readonly FileChange[], what: string): void =>
  copy(files.map(patchOf).join(''), what);

interface Props {
  what: Comparison;
  /** Of the files that are shown inside their page. */
  pages: Pages;
  /** A file of this name gets its line also when it did not change. */
  asked?: string;
  children?: ReactNode;
}

/** What differs between two versions: the fields, then the files line by line. */
export function Compare({ what: { fields, files }, pages, asked, children }: Props) {
  let room = AT_FIRST;
  const calm = asked && !files.some((file) => file.name === asked);
  return (
    <div className="sv-compare">
      {children}
      {fields.map(({ label, old, now }) => (
        <div key={label} className={isShort(old + now) ? 'sv-field slim' : 'sv-field'} data-change>
          <span>{label}</span>
          <div>
            {old && <s dir="auto">{cut(old)}</s>}
            {now && <b dir="auto">{cut(now)}</b>}
          </div>
        </div>
      ))}
      {files.map((file) => {
        const rows = Math.min(PER_FILE, rowsOf(file));
        const start = rows <= room || room === AT_FIRST ? rows : 0;
        room -= start;
        return <FilePart key={file.name} file={file} page={pages.get(file)} start={start} />;
      })}
      {calm && (
        <section className="sv-file" data-file={asked}>
          <header className="sv-file-head">
            <b className="t-cut" dir="auto">
              {asked}
            </b>
            <small>unchanged</small>
          </header>
        </section>
      )}
      {fields.length === 0 && files.length === 0 && !calm && (
        <p className="sv-calm">Nothing changed</p>
      )}
    </div>
  );
}

interface FileProps {
  file: FileChange;
  page: PagePart | undefined;
  start: number;
}

function FilePart({ file, page, start }: FileProps) {
  const { name, facts, count, binary } = file;
  const [rows, setRows] = useState(start);
  const part = useMemo(() => startOf(file, rows), [file, rows]);
  const inPage = !!page && rows > 0;
  const over = inPage ? 0 : part.over;
  return (
    <section className="sv-file" data-file={name} aria-label={name}>
      <header className="sv-file-head">
        <b className="t-cut" dir="auto" title={name}>
          {name}
        </b>
        <PlusMinus count={count} />
        {facts.length > 0 && (
          <small className="t-cut">
            {facts.map((fact, i) => (
              <Fragment key={fact}>
                {i > 0 && ' · '}
                <bdi>{fact}</bdi>
              </Fragment>
            ))}
          </small>
        )}
        {hasPatch(file) && (
          <button
            type="button"
            className="t-ib t-end"
            aria-label={`Copy the diff of ${name}`}
            title="Copy diff"
            onClick={() => copyPatch([file], `the diff of ${name}`)}
          >
            <Icon name="copy" size={15} />
          </button>
        )}
      </header>
      {binary && <p className="sv-binary">{binary}</p>}
      {inPage ? <InPage html={page.html} /> : part.blocks.length > 0 && <Lines {...part} />}
      {over > 0 &&
        (rows < MOST ? (
          <button
            type="button"
            className="t-btn ghost sv-over"
            data-change={part.blocks.length === 0 || undefined}
            onClick={() => setRows((n) => Math.min(MOST, n + 1000))}
          >
            {part.blocks.length > 0
              ? `Show more, ${many(over)} changed lines left`
              : `Show ${many(over)} changed lines`}
          </button>
        ) : (
          <p className="sv-binary">{many(over)} more changed lines</p>
        ))}
    </section>
  );
}
