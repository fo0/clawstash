import type { RefObject } from 'react';
import { begin } from '../app/begin';
import { useDropped } from './useDropped';

interface Props {
  className: string;
  /** Else the whole window takes them. */
  within?: RefObject<HTMLElement | null>;
}

/** Files dropped here begin a new stash. */
export function Drop({ className, within }: Props) {
  const over = useDropped((files) => begin({ files }), within);
  return over ? <p className={className}>New stash from these files</p> : null;
}
