import { useContext, useEffect, useMemo, useRef } from 'react';
import { TextEditor } from '../app/parts';
import { Content } from '../content/Content';
import { languageOf } from '../content/kind';
import { Icon } from '../shared/icons';
import type { FileDiff } from './diffs';
import type { Row } from './form';
import { marksOf } from '../diff/blocks';
import { withPlainEnds } from '../shared/lines';
import type { Heading } from './names';
import { OpenedContext } from './opened';
import { PageView, type Goal } from './PageView';
import { SectionList } from './Sections';
import { lineNumbers, wrapText } from './settings';
import type { TextPlace } from './TextEditor';
import type { Editor } from './useEditor';

const NO_MARKS = new Map();

interface Props {
  editor: Editor;
  row: Row;
  diff: FileDiff | undefined;
  place: TextPlace;
  headings: readonly Heading[];
  /** The finished page beside the text. */
  side: boolean;
  /** Room for the headings beside the text. */
  wide: boolean;
  /** First line in view. */
  top: number;
  /** The line the finished page goes along with. */
  follow: Goal | null;
  onMove: (at: { top: number; caret: number }) => void;
  goal: Goal | null;
  onJump: (line: number) => void;
}

/** The text of one file, with its headings or the finished page on the right. */
export function EditFile(props: Props) {
  const { editor, row, diff, place, headings, side, wide, top, follow, onMove, goal, onJump } =
    props;
  const wrap = wrapText.use() === 'true';
  const numbers = lineNumbers.use() === 'true';
  const language = useMemo(() => languageOf({ ...row, attachment: false }), [row]);
  // Of a new file every line is new, which nobody needs to be told.
  const marks = useMemo(
    () => (diff?.old ? marksOf(diff.before, diff.after, diff.blocks) : NO_MARKS),
    [diff],
  );
  const { write, step } = editor;
  const text = useMemo(() => withPlainEnds(row.content), [row.content]);
  const opened = useContext(OpenedContext);
  const { files } = editor.form;
  useEffect(() => {
    const line = opened.takeLine(row, files);
    if (line > 0) onJump(line);
  }, [opened, row, files, onJump]);
  return (
    <div className={side ? 'ed-both' : 'ed-one'}>
      <TextEditor
        key={row.id}
        text={text}
        language={language}
        label={`Text of ${row.filename || 'the file'}`}
        wrap={wrap}
        numbers={numbers}
        marks={marks}
        place={place}
        onWrite={(edit, before) => write(row.id, edit, before)}
        onStep={(way) => step(row.id, way)}
        onMove={onMove}
        goal={goal}
      />
      {side ? (
        <PageView row={row} diff={undefined} goal={follow} />
      ) : (
        wide && <SectionList headings={headings} top={top} onJump={onJump} />
      )}
    </div>
  );
}

/** A file without text to write on. */
export function BinaryFile({ editor, row }: { editor: Editor; row: Row }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="ed-binary">
      <Content file={row} mode="page" wrap numbers={false} />
      <button type="button" className="t-btn" onClick={() => picker.current?.click()}>
        <Icon name="refresh" /> Replace
      </button>
      <input
        ref={picker}
        type="file"
        hidden
        aria-label={`Replace ${row.filename}`}
        onChange={(event) => {
          const [file] = event.target.files ?? [];
          event.target.value = '';
          if (file) void editor.replaceFile(row.id, file);
        }}
      />
    </div>
  );
}
