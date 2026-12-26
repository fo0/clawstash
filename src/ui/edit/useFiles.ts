import { useCallback, useContext, useState, type RefObject } from 'react';
import { say } from '../app/toast';
import { freeName, rowOf, type Form, type Row } from './form';
import { addRows, flipBinary, readFiles, replaceData } from './fromFiles';
import { OpenedContext } from './opened';
import type { Session } from './useEditor';

interface Options {
  live: RefObject<Session>;
  set: (part: Partial<Form>) => void;
  setRow: (row: number, part: Partial<Row>) => void;
  setNotes: (notes: string[]) => void;
  /** Set once somebody chose the name of the first file. */
  named: RefObject<boolean>;
}

/** The files of the form: which one is in front, new ones, and what is done to one. */
export function useFiles({ live, set, setRow, setNotes, named }: Options) {
  const opened = useContext(OpenedContext);
  /** Undefined until somebody chose one, also when an unsaved text brings other rows. */
  const [front, setFront] = useState<number>();
  const [reading, setReading] = useState(false);

  const add = useCallback(
    (more: Row[], skipped: string[] = []) => {
      const { got, skipped: over } = addRows(live.current.form.files, more);
      const [first] = more.filter((row) => got.includes(row));
      if (first) {
        named.current = true;
        set({ files: got });
        setFront(first.id);
      }
      setNotes([...skipped, ...over]);
      return first?.id;
    },
    [live, named, set, setNotes],
  );
  /** An empty one. Returns its id, for the field that asks for its name. */
  const addNew = useCallback(() => {
    const { files } = live.current.form;
    const row = rowOf({ filename: freeName(files), content: '' });
    set({ files: [...files, row] });
    setFront(row.id);
    return row.id;
  }, [live, set]);

  const importFiles = useCallback(
    async (picked: File[], attachment = false) => {
      if (picked.length === 0) return;
      setReading(true);
      const { got, skipped } = await readFiles(picked, attachment);
      setReading(false);
      add(got, skipped);
    },
    [add],
  );

  const rename = useCallback(
    (row: number, filename: string) => {
      if (live.current.form.files[0]?.id === row) named.current = true;
      setRow(row, { filename });
    },
    [live, named, setRow],
  );

  /** Nothing asks before: it can be taken back. */
  const remove = useCallback(
    (row: number) => {
      const { files } = live.current.form;
      const at = files.findIndex((it) => it.id === row);
      const old = files[at];
      if (!old || files.length === 1) return;
      const next = files.filter((it) => it !== old);
      set({ files: next });
      setFront(next[Math.min(at, next.length - 1)]!.id);
      const undo = () => {
        const now = live.current.form.files;
        if (now.some((it) => it.id === row)) return;
        set({ files: [...now.slice(0, at), old, ...now.slice(at)] });
        setFront(row);
      };
      say(`Deleted ${old.filename || 'the file'}`, { undo });
    },
    [live, set],
  );

  const replaceFile = useCallback(
    async (row: number, file: File) => {
      const old = live.current.form.files.find((it) => it.id === row);
      if (!old) return;
      const { got, skipped } = await replaceData(old, file);
      setNotes(skipped);
      // Only what the file brought: the name may be another one by now.
      if (got) setRow(row, { content: got.content, encoding: got.encoding, attachment: true });
    },
    [live, setNotes, setRow],
  );

  const setBinary = useCallback(
    (row: number) => {
      const old = live.current.form.files.find((it) => it.id === row);
      if (!old) return;
      const { got, skipped } = flipBinary(old);
      setNotes(skipped);
      if (got) setRow(row, got);
    },
    [live, setNotes, setRow],
  );

  const { files } = live.current.form;
  return {
    front: (files.find((it) => it.id === front) ?? opened.row(files) ?? files[0]!).id,
    setFront,
    reading,
    add,
    addNew,
    importFiles,
    rename,
    remove,
    replaceFile,
    setBinary,
  };
}
