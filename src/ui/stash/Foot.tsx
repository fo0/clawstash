import type { ReactNode } from 'react';
import type { StashFile } from '../../types';
import { Icon } from '../shared/icons';
import { copyable, copyFile } from './copies';
import { EditLink } from './EditLink';
import { Maximize } from './frame';

interface Props {
  /** Null while there is one page or none to turn. */
  pages: { page: number; count: number; onTurn: (by: number) => void } | null;
  /** In the place of the pager: why there is none though the reader wants it. */
  lack?: string;
  phone: boolean;
  id: string;
  /** The file the reader is in. */
  front: StashFile | undefined;
  /** The menu of the sections. */
  children: ReactNode;
}

/** Below the page: where one is and the way on; on the phone also what the thumb needs. */
export function Foot({ pages, lack, phone, id, front, children }: Props) {
  const text = copyable(front);
  return (
    <footer className="sp-foot">
      {pages && <Pager {...pages} />}
      {lack && <span className="sp-lack">{lack}</span>}
      {children}
      {phone ? (
        <span className="t-acts t-end">
          <EditLink id={id} />
          {text && (
            <button
              type="button"
              className="t-ib"
              aria-label={`Copy ${text.filename}`}
              title="Copy file"
              onClick={() => copyFile(text)}
            >
              <Icon name="copy" size={17} />
            </button>
          )}
        </span>
      ) : (
        <Maximize />
      )}
    </footer>
  );
}

function Pager({ page, count, onTurn }: NonNullable<Props['pages']>) {
  return (
    <span className="sp-pager">
      <button
        type="button"
        className="t-ib"
        aria-label="Previous page"
        title="Previous page (←)"
        disabled={page === 0}
        onClick={() => onTurn(-1)}
      >
        <Icon name="left" />
      </button>
      <b role="status" aria-label={`Page ${page + 1} of ${count}`}>
        {page + 1} / {count}
      </b>
      <button
        type="button"
        className="t-ib"
        aria-label="Next page"
        title="Next page (→)"
        disabled={page === count - 1}
        onClick={() => onTurn(1)}
      >
        <Icon name="right" />
      </button>
    </span>
  );
}
