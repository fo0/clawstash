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
  /** For one of many: "Revoke nightly" where the button says "Revoke". */
  'aria-label'?: string;
}

const again = (word: ReactNode) =>
  typeof word === 'string' ? `Click again to ${word.toLowerCase()}` : 'Click again';
const nameOf = (label: string | undefined, armed: boolean, asking = 'Click again:') =>
  label && armed ? `${asking} ${label}` : label;

export function Sure(props: Props) {
  const { onSure, children, title, asking, disabled, className = 't-btn' } = props;
  const { armed, press } = useSure();
  return (
    <button
      type="button"
      className={armed ? `${className} sure` : className}
      aria-label={nameOf(props['aria-label'], !!armed, asking)}
      title={title}
      disabled={disabled}
      onClick={() => press('it', onSure)}
    >
      <span aria-live="polite">{armed ? (asking ?? again(children)) : children}</span>
    </button>
  );
}

export function SureItem(props: Props) {
  const { onSure, children, title, asking, disabled } = props;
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
      aria-label={nameOf(props['aria-label'], !!armed, asking)}
      title={title}
      disabled={disabled}
      onClick={() => press('it', run)}
    >
      <span aria-live="polite">{armed ? (asking ?? again(children)) : children}</span>
    </button>
  );
}
