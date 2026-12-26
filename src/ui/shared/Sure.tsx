import type { ReactNode } from 'react';
import { useMenu } from './menu-context';
import { useSure } from './useSure';

/**
 * A button whose second click runs. For what cannot be undone; everything else
 * runs at once and offers Undo (`say` in `toast.ts`).
 *
 *     <Sure onSure={remove} title="Deletes all versions">Delete</Sure>
 *     <SureItem onSure={remove}>Delete</SureItem>      in a `Menu`
 */
interface Props {
  onSure: () => void;
  children: ReactNode;
  /** What the second click will do, when the button's word does not say it. */
  title?: string;
  /** Words while armed; without them "Click again to delete". */
  asking?: string;
  disabled?: boolean;
  className?: string;
}

const again = (word: ReactNode) =>
  typeof word === 'string' ? `Click again to ${word.toLowerCase()}` : 'Click again';

export function Sure({ onSure, children, title, asking, disabled, className = 't-btn' }: Props) {
  const { armed, press } = useSure();
  return (
    <button
      type="button"
      className={armed ? `${className} sure` : className}
      title={title}
      disabled={disabled}
      onClick={() => press('it', onSure)}
    >
      <span aria-live="polite">{armed ? (asking ?? again(children)) : children}</span>
    </button>
  );
}

export function SureItem({ onSure, children, title, asking, disabled }: Props) {
  const { armed, press } = useSure();
  const close = useMenu();
  const run = () => {
    close();
    onSure();
  };
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={armed ? 't-mi sure' : 't-mi'}
      title={title}
      disabled={disabled}
      onClick={() => press('it', run)}
    >
      <span aria-live="polite">{armed ? (asking ?? again(children)) : children}</span>
    </button>
  );
}
