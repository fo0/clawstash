import type { ReactNode } from 'react';
import type { StashFile } from '../../types';
import { Icon } from '../shared/icons';
import { copyable, copyFile } from './copies';
import { EditLink } from './EditLink';

interface Props {
  id: string;
  /** The file the reader is in. */
  front: StashFile | undefined;
  /** What the tab itself has for the thumb. */
  children?: ReactNode;
}

/** Below the text on the phone: what the thumb needs. In a wider window all this stands in the row of the tabs. */
export function Foot({ id, front, children }: Props) {
  const text = copyable(front);
  return (
    <footer className="sp-foot">
      {children}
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
    </footer>
  );
}
