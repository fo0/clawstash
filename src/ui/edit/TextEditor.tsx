import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { lineAt, startOf } from '../shared/lines';
import type { Caret, Edit } from './history';
import { Gutter, Paint, type LineMarks } from './Paint';
import { typed } from './typing';
import { useTextView } from './useTextView';
import './text.css';

/** Where a reader left a text; written while they scroll and type. */
export interface TextPlace extends Caret {
  top: number;
  left: number;
  /** First line in view, from 1. */
  line: number;
  /** The `goal` that was gone to last. */
  goal?: object;
}

export interface TextEditorProps {
  text: string;
  /** Of Prism. */
  language: string;
  /** Names the field: "Text of notes.md". */
  label: string;
  wrap: boolean;
  numbers: boolean;
  /** Changed lines, from 0, with the words that differ. */
  marks: LineMarks;
  /** Kept by the caller, changed in place. */
  place: TextPlace;
  onWrite: (edit: Edit, before: Caret) => void;
  onStep: (way: 'undo' | 'redo') => Edit | null;
  /** The first line in view or the line of the caret is another one. */
  onMove: (at: { top: number; caret: number }) => void;
  /** Goes to a line; a new object goes there again. */
  goal: { line: number } | null;
}

/**
 * Up to here every line is an element of its own, with colours. A longer text is
 * drawn by the browser, and only the numbers in view are elements.
 */
const DRAWN_CHARS = 100_000;
const DRAWN_LINES = 3000;
/** The text of one file over the whole width. */
export default function TextEditor(props: TextEditorProps) {
  const { text, language, label, wrap, numbers, marks, place, goal } = props;
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const area = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => text.split('\n'), [text]);
  // Once long it stays plain: a change of the kind of drawing under a typing hand costs a jump.
  const [plain, setPlain] = useState(false);
  if (!plain && (text.length > DRAWN_CHARS || lines.length > DRAWN_LINES)) setPlain(true);

  const { scroller, tell, soon, reveal, gutter, height, view } = useTextView({
    area,
    box,
    plain,
    latest,
  });

  // Back in a text: where one was. Also after the kind of drawing changed.
  useLayoutEffect(() => {
    const field = area.current!;
    height.current = parseFloat(getComputedStyle(field).lineHeight) || 22;
    field.setSelectionRange(place.start, place.end);
    const element = scroller()!;
    element.scrollTop = place.top;
    element.scrollLeft = place.left;
    tell();
  }, [height, place, scroller, tell]);

  useLayoutEffect(() => {
    const { place: kept } = latest.current;
    // Once: back from another tab or file one is where one was, not there again.
    if (!goal || kept.goal === goal) return;
    kept.goal = goal;
    const field = area.current!;
    const at = startOf(field.value, goal.line);
    field.setSelectionRange(at, at);
    Object.assign(kept, { start: at, end: at });
    reveal(goal.line, false);
    tell();
  }, [goal, reveal, tell]);

  // === Typing ===
  /** Where the caret goes once the text of an own edit stands in the field. */
  const next = useRef<Caret | null>(null);
  useLayoutEffect(() => {
    const at = next.current;
    next.current = null;
    if (!at || !area.current) return;
    area.current.setSelectionRange(at.start, at.end);
    Object.assign(latest.current.place, { start: at.start, end: at.end });
    reveal(lineAt(text, at.start), true);
  }, [text, reveal]);
  useEffect(soon, [text, wrap, soon]);

  const step = useCallback((way: 'undo' | 'redo') => {
    next.current = latest.current.onStep(way);
  }, []);
  // From the menu of the browser or a shaken phone.
  useEffect(() => {
    const field = area.current!;
    const before = (event: InputEvent) => {
      const way = { historyUndo: 'undo', historyRedo: 'redo' }[event.inputType] as
        'undo' | 'redo' | undefined;
      if (!way) return;
      event.preventDefault();
      step(way);
    };
    field.addEventListener('beforeinput', before);
    return () => field.removeEventListener('beforeinput', before);
  }, [step]);

  /**
   * Tab indents only for somebody who is typing here: who comes with Tab goes on
   * with Tab, and Esc lets go of the field.
   */
  const typing = useRef(false);
  const pointed = useRef(false);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === 'Escape') {
      typing.current = false;
      return;
    }
    if (event.altKey) return;
    if (event.ctrlKey || event.metaKey) {
      const letter = key.toLowerCase();
      if (letter !== 'z' && !(letter === 'y' && event.ctrlKey)) return;
      event.preventDefault();
      step(letter === 'y' || event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (key === 'Tab' && !typing.current) return;
    const { value, selectionStart: start, selectionEnd: end } = event.currentTarget;
    const edit = typed(event, value, start, end, language === 'markdown');
    // Nothing to move out is no reason to leave the field.
    if (edit || key === 'Tab') event.preventDefault();
    if (!edit) return;
    typing.current = true;
    next.current = { start: edit.start, end: edit.end };
    props.onWrite(edit, { start, end });
  };

  const field = (
    <textarea
      ref={area}
      className={plain ? 'ed-area t-scroll' : 'ed-area'}
      value={text}
      wrap={wrap ? 'soft' : 'off'}
      spellCheck={false}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      aria-label={label}
      aria-describedby="ed-keys"
      onPointerDown={() => {
        pointed.current = true;
        typing.current = true;
      }}
      onFocus={() => {
        typing.current = pointed.current;
        pointed.current = false;
      }}
      onKeyDown={onKeyDown}
      onSelect={(event) => {
        const { selectionStart: start, selectionEnd: end } = event.currentTarget;
        Object.assign(place, { start, end });
        soon();
      }}
      onChange={(event) => {
        const { value, selectionStart: start, selectionEnd: end } = event.currentTarget;
        const before = { start: place.start, end: place.end };
        typing.current = true;
        Object.assign(place, { start, end });
        props.onWrite({ text: value, start, end }, before);
      }}
      onScroll={
        plain
          ? (event) => {
              // At once: the numbers must not lag behind the text.
              gutter.current?.style.setProperty('--ed-top', `${-event.currentTarget.scrollTop}px`);
              soon();
            }
          : undefined
      }
    />
  );

  const inView = { first: view.first, last: Math.min(lines.length, view.first + view.count) };
  const look = `ed-text ${wrap ? 'ed-wrap' : ''} ${numbers && !(plain && wrap) ? 'ed-numbers' : ''}`;
  return (
    <div
      ref={box}
      className={plain ? `${look} ed-long` : `${look} t-scroll`}
      style={{ '--ed-digits': String(lines.length).length } as CSSProperties}
      onScroll={plain ? undefined : soon}
    >
      {plain ? (
        !wrap && <Gutter {...inView} ref={gutter} marks={marks} numbers={numbers} />
      ) : (
        <Paint lines={lines} text={text} language={language} marks={marks} />
      )}
      {field}
      <span id="ed-keys" className="t-hide">
        Esc, then Tab leaves the text
      </span>
    </div>
  );
}
