import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { PlusMinus } from '../diff/Lines';
import { Icon } from '../shared/icons';
import { Menu, MenuItem, MenuLine } from '../shared/Menu';
import { useSize } from '../shared/useSize';
import type { FileDiff } from './diffs';
import { FileItems } from './FileMenu';
import { MAX_FILENAME, MAX_FILES, twiceNamed, wrongName, type Row } from './form';
import type { Editor } from './useEditor';

interface Props {
  editor: Editor;
  diffs: readonly FileDiff[];
  /** As one menu, with what is done to a file in it: the phone. */
  menu: boolean;
  /** Only choose: the Page tab changes no file. */
  readOnly?: boolean;
  /** The file whose name is being written, 0 for none. */
  naming: number;
  onNaming: (row: number) => void;
}

/** The files of the stash: which one is in front, new ones, and what is done to one. */
export function FileTabs({ editor, diffs, menu, readOnly, naming, onNaming }: Props) {
  const { form, front, setFront, importFiles, replaceFile, addNew, reading } = editor;
  const { files } = form;
  const twice = twiceNamed(files);
  const row = files.find((it) => it.id === front)!;
  const importer = useRef<HTMLInputElement>(null);
  const attacher = useRef<HTMLInputElement>(null);
  const replacer = useRef<HTMLInputElement>(null);
  // The menu is gone by the time a file is picked, and another one may be in front.
  const replacing = useRef(0);

  // Side by side while there is room for all of them, else a menu.
  const [sizeRef, size] = useSize<HTMLDivElement>();
  const box = useRef<HTMLDivElement | null>(null);
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      box.current = element;
      return sizeRef(element);
    },
    [sizeRef],
  );
  const key = files.map((it) => it.filename).join('/') + (naming ? ' ' : '');
  const [need, setNeed] = useState({ key: '', width: 0 });
  useLayoutEffect(() => {
    const chips = box.current?.querySelector<HTMLElement>('.ed-chips');
    if (chips) setNeed({ key, width: chips.offsetWidth });
  }, [key]);
  const tools = readOnly ? 0 : TOOLS;
  const tight = menu || (!!size && need.key === key && need.width > size.width - tools);

  const wrongOf = (it: Row) =>
    twice.has(it.filename.trim()) ? 'Two files have this name' : wrongName(it.filename);
  const countOf = (it: Row) => diffs.find((diff) => diff.id === it.id && diff.old)?.count;
  const input = (
    <NameField
      key={naming}
      row={files.find((it) => it.id === naming)}
      onDone={(name) => {
        if (name) editor.rename(naming, name);
        onNaming(0);
      }}
    />
  );
  const items = (
    <FileItems
      editor={editor}
      row={row}
      onRename={() => onNaming(row.id)}
      onReplace={() => {
        replacing.current = row.id;
        replacer.current?.click();
      }}
    />
  );
  const chips: ReactNode = files.map((it) =>
    it.id === naming ? (
      <span key={it.id}>{input}</span>
    ) : (
      <button
        key={it.id}
        type="button"
        className={`ed-chip ${it.id === front ? 'on' : ''} ${!readOnly && wrongOf(it) ? 'ed-wrong' : ''}`}
        aria-current={it.id === front || undefined}
        title={(!readOnly && wrongOf(it)) || it.filename}
        onClick={() => setFront(it.id)}
        onDoubleClick={() => !readOnly && onNaming(it.id)}
      >
        <span className="t-cut">{it.filename || 'No name'}</span>
        <PlusMinus count={countOf(it)} />
      </button>
    ),
  );

  return (
    <div className="ed-files" ref={ref}>
      {tight ? (
        naming ? (
          input
        ) : (
          <Menu
            label="File"
            worded
            className="ed-file-menu"
            button={(props) => (
              <button
                {...props}
                className={`t-btn ghost ed-pick ${wrongOf(row) ? 'ed-wrong' : ''}`}
                title={wrongOf(row) || row.filename}
              >
                <span className="t-cut">{row.filename || 'No name'}</span>
                <PlusMinus count={countOf(row)} />
                <Icon name="down" size={14} />
              </button>
            )}
          >
            {files.length > 1 &&
              files.map((it) => (
                <MenuItem
                  key={it.id}
                  on={it.id === front}
                  hint={<PlusMinus count={countOf(it)} />}
                  title={wrongOf(it) || it.filename}
                  className={wrongOf(it) ? 'ed-wrong' : ''}
                  onSelect={() => setFront(it.id)}
                >
                  {it.filename || 'No name'}
                </MenuItem>
              ))}
            {menu && files.length > 1 && !readOnly && <MenuLine />}
            {menu && !readOnly && items}
          </Menu>
        )
      ) : (
        <div className="ed-chips">{chips}</div>
      )}
      {!readOnly && (
        <Menu
          label="Add a file"
          button={(props) => (
            <button {...props} className="t-ib" disabled={reading}>
              <Icon name="plus" />
            </button>
          )}
        >
          <MenuItem disabled={files.length >= MAX_FILES} onSelect={() => onNaming(addNew())}>
            New file
          </MenuItem>
          <MenuItem onSelect={() => importer.current?.click()}>Import files</MenuItem>
          <MenuItem
            title="Offered as files to take, not shown as text"
            onSelect={() => attacher.current?.click()}
          >
            Attach files
          </MenuItem>
        </Menu>
      )}
      {!readOnly && !menu && (
        <Menu
          label={`More for ${row.filename}`}
          button={(props) => (
            <button {...props} className="t-ib">
              <Icon name="dots" />
            </button>
          )}
        >
          {items}
        </Menu>
      )}
      <Picker name="Import files" ref={importer} onPick={(picked) => void importFiles(picked)} />
      <Picker
        name="Attach files"
        ref={attacher}
        onPick={(picked) => void importFiles(picked, true)}
      />
      <Picker
        name="Replace the file"
        ref={replacer}
        single
        onPick={([file]) => file && void replaceFile(replacing.current, file)}
      />
    </div>
  );
}

/** Room of the two buttons behind the names. */
const TOOLS = 64;

interface PickerProps {
  name: string;
  ref: RefObject<HTMLInputElement | null>;
  single?: boolean;
  onPick: (files: File[]) => void;
}
const Picker = ({ name, ref, single, onPick }: PickerProps) => (
  <input
    ref={ref}
    type="file"
    multiple={!single}
    hidden
    aria-label={name}
    onChange={(event) => {
      const files = [...(event.target.files ?? [])];
      // Otherwise the same file cannot be picked twice.
      event.target.value = '';
      onPick(files);
    }}
  />
);

/** Enter or a click elsewhere takes the name, Esc leaves the old one. */
function NameField({ row, onDone }: { row?: Row; onDone: (name: string) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(row?.filename ?? '');
  const done = useRef(false);
  const end = (value: string) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  useLayoutEffect(() => {
    const dot = field.current!.value.lastIndexOf('.');
    // After the menu gave the focus back to its button.
    const timer = setTimeout(() => {
      field.current?.focus();
      field.current?.setSelectionRange(0, dot > 0 ? dot : -1);
    });
    return () => clearTimeout(timer);
  }, []);
  return (
    <input
      ref={field}
      className="t-in ed-naming"
      aria-label="File name"
      maxLength={MAX_FILENAME}
      value={name}
      autoCapitalize="off"
      autoComplete="off"
      spellCheck={false}
      onChange={(event) => setName(event.target.value)}
      onBlur={() => end(name.trim())}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') end(name.trim());
        if (event.key === 'Escape') end('');
      }}
    />
  );
}
