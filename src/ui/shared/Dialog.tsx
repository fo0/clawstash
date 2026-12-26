import { useId, useRef, useLayoutEffect, type ReactNode } from 'react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useLayer } from '../app/layers';
import { Icon } from './icons';

/**
 * A box over the page, for the rare thing that is not a place of its own (the
 * list of keys). Settings, forms and confirmations stay in the page.
 *
 *     {open && <Dialog title="Keys" onClose={close}>…</Dialog>}
 */
interface Props {
  title: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ title, className, onClose, children }: Props) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box, true);
  useLayer(true, onClose, { modal: true });
  useLayoutEffect(() => box.current?.focus(), []);
  return (
    <div className="t-over">
      <button
        type="button"
        className="t-scrim"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        className={`t-dialog t-scroll ${className ?? ''}`}
      >
        <div className="t-dialog-top">
          <h2 id={id} className="t-h3">
            {title}
          </h2>
          <button type="button" className="t-ib" aria-label="Close" title="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
