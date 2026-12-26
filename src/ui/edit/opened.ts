import { createContext } from 'react';
import type { Row } from './form';

/** Where the address says that writing begins: a file, and a line one goes to once. */
export interface Opened {
  /** The row in front, if the file is (still) there. */
  row: (rows: readonly Row[]) => Row | undefined;
  /** The line, for the first look at that file; 0 from then on and for every other one. */
  takeLine: (row: Row, rows: readonly Row[]) => number;
}

export function openedAt(file: string, line: number): Opened {
  let left = line;
  const row = (rows: readonly Row[]) => (file ? rows.find((it) => it.filename === file) : rows[0]);
  return {
    row,
    takeLine: (at, rows) => {
      if (row(rows)?.id !== at.id) return 0;
      const taken = left;
      left = 0;
      return taken;
    },
  };
}

export const OpenedContext = createContext<Opened>(openedAt('', 0));
