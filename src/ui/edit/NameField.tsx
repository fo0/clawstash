import { useId, useLayoutEffect, useRef, useState } from 'react';
import { MAX_FILENAME } from './form';

/** How it ended: with Enter, with Esc, left for another field, or left for nothing. */
export type NameEnd = 'enter' | 'esc' | 'left' | 'blur';

interface Props {
  name: string;
  /** A new file: the proposed name goes as a whole, not only what stands before the ending. */
  whole: boolean;
  /** What is wrong with a name, or ''. */
  wrongOf: (name: string) => string;
  /** The name, null to leave the old one. */
  onDone: (name: string | null, how: NameEnd) => void;
}

/**
 * Enter or a click elsewhere takes the name, Esc leaves the old one. A wrong one
 * keeps the field open on Enter; after a click it is marked, and saving asks again.
 */
export function NameField({ name: old, whole, wrongOf, onDone }: Props) {
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const [name, setName] = useState(old);
  // Not while the first letters are typed.
  const [tried, setTried] = useState(() => wrongOf(old) !== '');
  const wrong = tried ? wrongOf(name) : '';
  const done = useRef(false);
  const end = (value: string | null, how: NameEnd) => {
    if (done.current) return;
    done.current = true;
    onDone(value, how);
  };
  useLayoutEffect(() => {
    const dot = whole ? 0 : field.current!.value.lastIndexOf('.');
    // After the menu gave the focus back to its button.
    const timer = setTimeout(() => {
      field.current?.focus();
      field.current?.setSelectionRange(0, dot > 0 ? dot : field.current.value.length);
    });
    return () => clearTimeout(timer);
  }, [whole]);
  return (
    <span className="ed-rename">
      <input
        ref={field}
        className="t-in ed-naming"
        dir="auto"
        aria-label="File name"
        aria-invalid={!!wrong}
        aria-describedby={wrong ? id : undefined}
        maxLength={MAX_FILENAME}
        value={name}
        autoCapitalize="off"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setName(event.target.value)}
        onBlur={(event) => end(name.trim(), event.relatedTarget ? 'left' : 'blur')}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') end(null, 'esc');
          if (event.key !== 'Enter') return;
          // The focus goes on: the key must not act there, too.
          event.preventDefault();
          if (wrongOf(name)) setTried(true);
          else end(name.trim(), 'enter');
        }}
      />
      {wrong && (
        <small id={id} role="alert" className="ed-misnamed">
          {wrong}
        </small>
      )}
    </span>
  );
}
