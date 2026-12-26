import { useEffect, useMemo, useState } from 'react';
import { setting } from '../app/setting';
import { part } from '../shared/part';
import { Seg } from '../shared/Seg';
import type { Comparison, FileChange } from './comparison';
import type { PagePart } from './inPage';

/** The page of each file whose change it can show. */
export type Pages = ReadonlyMap<FileChange, PagePart>;

/** How the changes of a Markdown file are shown, in this browser. */
export const showAs = setting('clawstash_changes_as', ['page', 'lines']);
const NONE: Pages = new Map();
/** Characters of one comparison that are worked on at once, else between the frames. */
const AT_ONCE = 60_000;

const lib = part(() => import('./PageChange'));

export function InPage({ html }: { html: string }) {
  const There = lib.use(true)?.PageChange;
  return There ? <There html={html} /> : null;
}

const sizeOf = ({ before, after }: FileChange) =>
  [...before, ...after].reduce((sum, it) => sum + it.length + 1, 0);

/** Undefined while the pages are on their way; empty for lines: the reader wants them, or the code for pages did not come. */
export function useChangePages(what: Comparison | undefined): Pages | undefined {
  const as = showAs.use();
  const files = useMemo(() => what?.files.filter((it) => it.page) ?? [], [what]);
  const wanted = as === 'page' && files.length > 0;
  const { it, again } = lib.useLoaded(wanted);
  const inPage = it?.inPage;
  const quick = useMemo(() => {
    if (!inPage || files.reduce((sum, it) => sum + sizeOf(it), 0) > AT_ONCE) return;
    const pages = new Map<FileChange, PagePart>();
    for (const file of files) {
      const work = inPage(file);
      let at = work.next();
      while (!at.done) at = work.next();
      if (at.value) pages.set(file, at.value);
    }
    return pages;
  }, [inPage, files]);

  const [late, setLate] = useState<{ files: FileChange[]; pages: Pages }>();
  useEffect(() => {
    if (!inPage || quick) return;
    const pages = new Map<FileChange, PagePart>();
    const left = [...files];
    let work: ReturnType<typeof inPage> | null = null;
    const step = () => {
      const file = left[0];
      if (!file) return setLate({ files, pages });
      work ??= inPage(file);
      const at = work.next();
      if (at.done) {
        if (at.value) pages.set(file, at.value);
        left.shift();
        work = null;
      }
      timer = setTimeout(step);
    };
    let timer = setTimeout(step);
    return () => clearTimeout(timer);
  }, [inPage, quick, files]);

  if (!what) return;
  if (!wanted || again) return NONE;
  return quick ?? (late?.files === files ? late.pages : undefined);
}

/** "In the page | Lines"; nothing where no file has a page. */
export function ShowAs({ what }: { what: Comparison | undefined }) {
  const as = showAs.use();
  if (!what?.files.some((it) => it.page)) return null;
  return (
    <Seg
      small
      className="sv-as"
      label="Show changes"
      value={as}
      onChange={showAs.set}
      options={[
        { value: 'page', label: 'In the page' },
        { value: 'lines', label: 'Lines' },
      ]}
    />
  );
}
