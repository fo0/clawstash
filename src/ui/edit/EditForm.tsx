import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { TagComboboxHandle } from '../../components/editor/TagCombobox';
import type { Stash } from '../../types';
import { Link } from '../app/Link';
import { to } from '../app/route';
import { Screen } from '../app/Screen';
import { useApp } from '../app/store';
import { languageOf } from '../content/kind';
import { Dot } from '../shared/Dot';
import { Seg } from '../shared/Seg';
import { useDropped } from '../shared/useDropped';
import { useSize } from '../shared/useSize';
import { Changes } from './Changes';
import { DetailsForm } from './DetailsForm';
import { diffFiles, wordsFor } from './diffs';
import { BinaryFile, EditFile } from './EditFile';
import { PlusMinus } from '../diff/Lines';
import { FileTabs } from './FileTabs';
import { formOf } from './form';
import { Head } from './Head';
import { countOf } from '../diff/blocks';
import { firstSentence, headingsOf } from './names';
import { Notes } from './Notes';
import { PageTab, type Goal } from './PageView';
import { SaveBar } from './SaveBar';
import { SectionMenu } from './Sections';
import { sideBySide } from './settings';
import { StateField } from './StateField';
import type { TextPlace } from './TextEditor';
import { useEditor } from './useEditor';
import { useKeyboardRoom } from './useKeyboardRoom';
import './edit.css';

type EditTab = 'page' | 'text' | 'changes' | 'details';

interface Props {
  stash?: Stash;
  template?: Stash;
  fresh?: boolean;
  /** The stash was deleted while it is open here. */
  deleted?: boolean;
}

/** Below this the headings go into a menu: the text needs the room. */
const WIDE = 1000;
const HIGH = 340;

export function EditForm({ stash, template, fresh, deleted }: Props) {
  const { width } = useApp();
  const phone = width === 'phone';
  const [tab, setTab] = useState<EditTab>('text');
  const [naming, setNaming] = useState(0);
  const [at, setAt] = useState({ top: 1, caret: 1 });
  const latestAt = useRef(at);
  const [follow, setFollow] = useState<Goal | null>(null);
  const [wish, setGoal] = useState<Goal | null>(null);
  /** Which change the tab shows: mine, or what somebody else saved. */
  const [whose, setWhose] = useState<'mine' | 'theirs'>('mine');

  // Where one was in each file; the fields come and go with the tabs.
  const places = useRef(new Map<number, TextPlace>());
  const placeOf = (row: number): TextPlace => {
    const known = places.current.get(row) ?? { start: 0, end: 0, top: 0, left: 0, line: 1 };
    places.current.set(row, known);
    return known;
  };

  const tags = useRef<TagComboboxHandle>(null);
  const front = useRef(0);
  const editor = useEditor({
    stash,
    template,
    fresh,
    deleted,
    pendingTags: () => tags.current?.commitPending() ?? [],
    place: () => {
      const row = editor.form.files.find((it) => it.id === front.current);
      const line = row ? placeOf(row.id).line : 1;
      return { file: row?.filename.trim() ?? '', line: line > 1 ? line : 0 };
    },
  });
  const { base, form, start, theirs, version, dirty } = editor;
  const row = form.files.find((it) => it.id === editor.front)!;
  useEffect(() => {
    front.current = row.id;
  });

  const goal = wish?.row === row.id ? wish : null;

  // The comparison follows the typing, it does not hold it up.
  const shown = useDeferredValue(form);
  const diffs = useMemo(() => (base ? diffFiles(shown, start) : []), [base, shown, start]);
  const words = useMemo(() => wordsFor(shown, start, diffs), [shown, start, diffs]);
  const diff = diffs.find((it) => it.id === row.id);
  const count = countOf(diffs.flatMap((it) => it.blocks));
  const text = useDeferredValue(row);
  const others = useMemo(
    () => (theirs && base ? { form: formOf(theirs), start: formOf(base) } : null),
    [theirs, base],
  );
  const headings = useMemo(
    () =>
      languageOf({ ...text, attachment: false }) === 'markdown' ? headingsOf(text.content) : [],
    [text],
  );
  const hint = useMemo(() => firstSentence([text, ...shown.files]), [text, shown.files]);

  const [sheet, size] = useSize<HTMLDivElement>();
  const wide = !!size && size.width >= WIDE && size.height >= HIGH;
  const side = sideBySide.use() === 'on' && !phone;
  const ofFile = tab === 'page' || tab === 'text';
  const binary = row.encoding === 'base64';

  const save = async () => {
    const wrong = await editor.save();
    if (!wrong) return;
    editor.setFront(wrong);
    setTab('text');
  };
  const latest = useRef({ save, ready: editor.ready });
  useEffect(() => {
    latest.current = { save, ready: editor.ready };
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 's')
        return;
      // Never the page of the browser, also when there is nothing to save.
      event.preventDefault();
      if (latest.current.ready) void latest.current.save();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const over = useDropped((files) => void editor.importFiles(files));
  const room = useKeyboardRoom();
  const onTop = useCallback(
    (top: number) => setAt((old) => (old.top === top ? old : { ...old, top })),
    [],
  );
  const onMove = useCallback((next: { top: number; caret: number }) => {
    const old = latestAt.current;
    latestAt.current = next;
    setAt(next);
    // The page goes along with what moved: the caret, or the text under the wheel.
    if (next.caret !== old.caret) {
      setFollow({ row: front.current, line: next.caret, gently: true });
    } else if (next.top !== old.top) setFollow({ row: front.current, line: next.top });
  }, []);
  const jump = (line: number) => setGoal({ row: row.id, line });
  const show = (next: EditTab) => {
    setGoal(null);
    if (next === 'page') setGoal({ row: row.id, line: placeOf(row.id).line });
    setTab(next);
  };

  const tabOf = (name: EditTab, children: ReactNode) => (
    <button
      type="button"
      className={tab === name ? 'ed-tab on' : 'ed-tab'}
      aria-current={tab === name ? 'page' : undefined}
      onClick={() => show(name)}
    >
      {children}
    </button>
  );
  const sections = ofFile && !binary && (!wide || (side && tab === 'text')) && (
    <SectionMenu headings={headings} top={at.top} onJump={jump} />
  );

  return (
    <Screen
      title={base ? `Edit ${base.name}` : template ? 'Duplicate' : 'New stash'}
      className={room ? 'ed slim' : 'ed'}
    >
      <Head editor={editor} />
      <nav className="ed-tabs" aria-label="Stash">
        <div className="ed-tab-row t-scroll">
          {tabOf('page', 'Page')}
          {tabOf('text', <>Edit {dirty && <Dot label="Not saved" />}</>)}
          {base && tabOf('changes', <>Changes {!phone && <PlusMinus count={count} />}</>)}
          {base && (
            <Link className="ed-tab" to={to.stash(base.id, { tab: 'versions' })}>
              Versions {!phone && <small>{base.version}</small>}
            </Link>
          )}
          {tabOf('details', 'Details')}
        </div>
        {ofFile && (
          <div className="ed-tools">
            <FileTabs
              editor={editor}
              diffs={diffs}
              menu={phone}
              readOnly={tab === 'page'}
              naming={naming}
              onNaming={setNaming}
            />
            {sections}
            {tab === 'text' && !phone && !binary && (
              <button
                type="button"
                role="switch"
                aria-checked={side}
                className="t-toggle"
                title="The finished page beside the text"
                onClick={() => sideBySide.set(side ? 'off' : 'on')}
              >
                <i className={side ? 't-sw on' : 't-sw'} /> Side by side
              </button>
            )}
          </div>
        )}
        {tab === 'changes' && (
          <div className="ed-tools">
            {theirs ? (
              <Seg
                label="Whose changes"
                small
                value={whose}
                onChange={setWhose}
                options={[
                  { value: 'mine', label: 'Mine' },
                  { value: 'theirs', label: 'Theirs' },
                ]}
              />
            ) : (
              <span className="ed-said">Not saved yet</span>
            )}
          </div>
        )}
      </nav>
      <div className="ed-sheet" ref={sheet}>
        <Notes
          editor={editor}
          onSee={() => {
            setWhose('theirs');
            setTab('changes');
          }}
        />
        {tab === 'text' && (
          <StateField value={form.state} hint={hint} onChange={(state) => editor.set({ state })} />
        )}
        {tab === 'text' &&
          (binary ? (
            <BinaryFile editor={editor} row={row} />
          ) : (
            <EditFile
              editor={editor}
              row={row}
              diff={diff}
              place={placeOf(row.id)}
              headings={headings}
              side={side}
              wide={wide}
              top={at.top}
              follow={follow?.row === row.id ? follow : null}
              onMove={onMove}
              goal={goal}
              onJump={jump}
            />
          ))}
        {tab === 'page' && (
          <PageTab
            key={row.id}
            row={row}
            diff={diff}
            headings={headings}
            wide={wide && !binary}
            top={at.top}
            onTop={onTop}
            goal={goal}
            onJump={jump}
          />
        )}
        {tab === 'changes' && base && (
          <Changes {...(others && whose === 'theirs' ? others : { form: shown, start })} />
        )}
        {tab === 'details' && <DetailsForm editor={editor} tags={tags} />}
        <SaveBar
          editor={editor}
          words={words}
          files={version ? diffs.filter((it) => it.kind !== 'same').map((it) => it.name) : []}
          onSave={() => void save()}
        />
        {over && <p className="ed-drop">Add to this stash</p>}
      </div>
    </Screen>
  );
}
