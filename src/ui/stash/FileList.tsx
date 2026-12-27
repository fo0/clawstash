import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { StashFile } from '../../types';
import { fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';

interface Props {
  files: readonly StashFile[];
  /** Names of the files the reader has in front, the first one first. */
  shown: readonly string[];
  onFile: (name: string) => void;
}

/** The files of a stash left of the text, where there is room for them; else they stand in `Tabs`. */
export function FileList({ files, shown, onFile }: Props) {
  const front = shown[0] ?? '';
  const at = files.findIndex((file) => file.filename === front);
  const box = useRef<HTMLElement>(null);

  // The one in front stays in view. Not `scrollIntoView`: that moves the page as well.
  useLayoutEffect(() => {
    const list = box.current;
    const item = list?.querySelector('[aria-current]')?.getBoundingClientRect();
    if (!list || !item) return;
    const { top, bottom: end } = list.getBoundingClientRect();
    // The band may lie over the lower end.
    const bottom = end - (parseFloat(getComputedStyle(list).paddingBottom) || 0);
    if (item.top < top) list.scrollTop += item.top - top;
    else if (item.bottom > bottom) list.scrollTop += item.bottom - bottom;
  }, [front, files]);

  return (
    <nav ref={box} className="sp-list t-scroll" aria-label="Files">
      {at >= 0 && <i className="sp-list-mark" style={{ '--sp-at': at } as CSSProperties} />}
      {files.map((file) => {
        const { filename } = file;
        return (
          <button
            key={filename}
            type="button"
            className={shown.includes(filename) ? 'sp-list-item on' : 'sp-list-item'}
            aria-current={filename === front || undefined}
            title={filename}
            onClick={() => onFile(filename)}
          >
            <span className="t-cut" dir="auto">
              {filename}
            </span>
            <small>{formatBytes(fileDataSize(file))}</small>
          </button>
        );
      })}
    </nav>
  );
}
